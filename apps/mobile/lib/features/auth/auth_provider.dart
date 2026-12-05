import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config/app_config.dart';
import '../../core/network/api_client.dart';
import 'auth_models.dart';

final themeModeProvider = StateProvider<ThemeMode>((ref) => ThemeMode.system);

final tokenStorageProvider = Provider<TokenStorage>((ref) => SecureTokenStorage());

final Provider<ApiClient> apiClientProvider = Provider<ApiClient>((ref) {
  final storage = ref.watch(tokenStorageProvider);
  return ApiClient(
    baseUrl: AppConfig.apiBaseUrl,
    tokenStorage: storage,
    onSessionInvalidated: () {
      ref.read(authControllerProvider.notifier).forceSignedOut();
    },
  );
});

class AuthState {
  const AuthState({
    this.isInitializing = true,
    this.isLoading = false,
    this.user,
    this.errorMessage,
  });

  final bool isInitializing;
  final bool isLoading;
  final AuthUser? user;
  final String? errorMessage;

  bool get isAuthenticated => user != null;

  AuthState copyWith({
    bool? isInitializing,
    bool? isLoading,
    AuthUser? user,
    bool clearUser = false,
    String? errorMessage,
    bool clearError = false,
  }) {
    return AuthState(
      isInitializing: isInitializing ?? this.isInitializing,
      isLoading: isLoading ?? this.isLoading,
      user: clearUser ? null : (user ?? this.user),
      errorMessage: clearError ? null : (errorMessage ?? this.errorMessage),
    );
  }
}

class AuthController extends StateNotifier<AuthState> {
  AuthController(this._api, this._storage) : super(const AuthState());

  final ApiClient _api;
  final TokenStorage _storage;

  Future<void> bootstrap() async {
    final token = await _storage.getAccessToken();
    if (token == null || token.isEmpty) {
      state = state.copyWith(isInitializing: false, clearUser: true);
      return;
    }
    await refreshProfile(silent: true);
    state = state.copyWith(isInitializing: false);
  }

  Future<void> refreshProfile({bool silent = false}) async {
    try {
      final res = await _api.dio.get('/users/me');
      final data = res.data['data'] as Map<String, dynamic>;
      state = state.copyWith(
        user: AuthUser.fromJson(data),
        clearError: true,
      );
    } catch (e) {
      if (!silent) {
        state = state.copyWith(errorMessage: ApiClient.parseError(e).message);
      } else {
        await _storage.clearTokens();
        state = state.copyWith(clearUser: true);
      }
    }
  }

  Future<bool> login(String identifier, String password) async {
    state = state.copyWith(isLoading: true, clearError: true);
    try {
      final res = await _api.dio.post(
        '/auth/login',
        data: {'identifier': identifier.trim(), 'password': password},
      );
      final data = res.data['data'] as Map<String, dynamic>;
      await _storage.saveTokens(
        accessToken: data['accessToken'] as String,
        refreshToken: data['refreshToken'] as String,
      );
      state = state.copyWith(
        isLoading: false,
        user: AuthUser.fromJson(data['user'] as Map<String, dynamic>),
      );
      return true;
    } catch (e) {
      state = state.copyWith(
        isLoading: false,
        errorMessage: ApiClient.parseError(e).message,
      );
      return false;
    }
  }

  Future<bool> register({
    required String fullName,
    required String email,
    required String employeeId,
    required String password,
    required String confirmPassword,
  }) async {
    state = state.copyWith(isLoading: true, clearError: true);
    try {
      await _api.dio.post(
        '/auth/register',
        data: {
          'fullName': fullName.trim(),
          'email': email.trim(),
          'employeeId': employeeId.trim(),
          'password': password,
          'confirmPassword': confirmPassword,
        },
      );
      state = state.copyWith(isLoading: false);
      return true;
    } catch (e) {
      state = state.copyWith(
        isLoading: false,
        errorMessage: ApiClient.parseError(e).message,
      );
      return false;
    }
  }

  Future<bool> verifyEmail(String token) async {
    state = state.copyWith(isLoading: true, clearError: true);
    try {
      await _api.dio.post('/auth/verify-email', data: {'token': token.trim()});
      await refreshProfile(silent: true);
      state = state.copyWith(isLoading: false);
      return true;
    } catch (e) {
      state = state.copyWith(
        isLoading: false,
        errorMessage: ApiClient.parseError(e).message,
      );
      return false;
    }
  }

  Future<bool> forgotPassword(String email) async {
    state = state.copyWith(isLoading: true, clearError: true);
    try {
      await _api.dio.post('/auth/forgot-password', data: {'email': email.trim()});
      state = state.copyWith(isLoading: false);
      return true;
    } catch (e) {
      state = state.copyWith(
        isLoading: false,
        errorMessage: ApiClient.parseError(e).message,
      );
      return false;
    }
  }

  Future<bool> resetPassword({
    required String token,
    required String newPassword,
    required String confirmPassword,
  }) async {
    state = state.copyWith(isLoading: true, clearError: true);
    try {
      await _api.dio.post(
        '/auth/reset-password',
        data: {
          'token': token.trim(),
          'newPassword': newPassword,
          'confirmPassword': confirmPassword,
        },
      );
      state = state.copyWith(isLoading: false);
      return true;
    } catch (e) {
      state = state.copyWith(
        isLoading: false,
        errorMessage: ApiClient.parseError(e).message,
      );
      return false;
    }
  }

  Future<void> logout({bool allDevices = false}) async {
    try {
      await _api.dio.post(allDevices ? '/auth/logout-all' : '/auth/logout');
    } catch (_) {
      // Clear local session regardless of network response
    }
    await _storage.clearTokens();
    state = state.copyWith(clearUser: true, clearError: true);
  }

  void forceSignedOut() {
    state = state.copyWith(clearUser: true);
  }
}

final StateNotifierProvider<AuthController, AuthState> authControllerProvider =
    StateNotifierProvider<AuthController, AuthState>((ref) {
  final api = ref.watch(apiClientProvider);
  final storage = ref.watch(tokenStorageProvider);
  return AuthController(api, storage);
});
