import 'package:batchbridge_mobile/core/config/app_config.dart';
import 'package:batchbridge_mobile/core/network/api_client.dart';
import 'package:batchbridge_mobile/core/theme/app_theme.dart';
import 'package:batchbridge_mobile/core/utils/money_and_date.dart';
import 'package:batchbridge_mobile/features/auth/auth_models.dart';
import 'package:batchbridge_mobile/features/auth/auth_provider.dart';
import 'package:batchbridge_mobile/features/auth/auth_screens.dart';
import 'package:batchbridge_mobile/main.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _InMemoryTokenStorage implements TokenStorage {
  String? _access;
  String? _refresh;

  @override
  Future<void> clearTokens() async {
    _access = null;
    _refresh = null;
  }

  @override
  Future<String?> getAccessToken() async => _access;

  @override
  Future<String?> getRefreshToken() async => _refresh;

  @override
  Future<void> saveTokens({
    required String accessToken,
    required String refreshToken,
  }) async {
    _access = accessToken;
    _refresh = refreshToken;
  }
}

void main() {
  group('MoneyAndDate unit tests', () {
    test('formats integer paise without floating point', () {
      expect(MoneyAndDate.formatPaise(20000), '₹200.00');
      expect(MoneyAndDate.formatPaise(13050), '₹130.50');
      expect(MoneyAndDate.formatPaiseCompact(20000), '₹200');
      expect(MoneyAndDate.formatPaiseCompact(7050), '₹70.50');
    });

    test('enforces Monday–Friday operating weekdays only', () {
      expect(MoneyAndDate.isOperatingWeekday(DateTime(2026, 12, 4)), isTrue); // Fri
      expect(MoneyAndDate.isOperatingWeekday(DateTime(2026, 12, 5)), isFalse); // Sat
      expect(MoneyAndDate.isOperatingWeekday(DateTime(2026, 12, 6)), isFalse); // Sun
      expect(MoneyAndDate.isOperatingWeekday(DateTime(2026, 12, 7)), isTrue); // Mon

      expect(
        MoneyAndDate.countOperatingWeekdays(
          DateTime(2026, 12, 4),
          DateTime(2026, 12, 9),
        ),
        4,
      );
    });
  });

  group('Material 3 Theme & Widget tests', () {
    test('uses BatchBridge brand colors in light and dark themes', () {
      final light = AppTheme.light();
      final dark = AppTheme.dark();
      expect(light.useMaterial3, isTrue);
      expect(dark.useMaterial3, isTrue);
      expect(light.colorScheme.primary, BrandColors.primary);
      expect(light.colorScheme.secondary, BrandColors.secondary);
      expect(light.scaffoldBackgroundColor, BrandColors.background);
    });

    testWidgets('boots to Onboarding, navigates to Login & validates empty submit',
        (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            tokenStorageProvider.overrideWithValue(_InMemoryTokenStorage()),
          ],
          child: const BatchBridgeApp(),
        ),
      );

      await tester.pumpAndSettle();

      expect(find.text(AppConfig.appName), findsOneWidget);
      expect(find.text(AppConfig.tagline), findsOneWidget);
      expect(find.text('Weekdays Only (Mon–Fri)'), findsOneWidget);

      await tester.tap(find.text('Sign In'));
      await tester.pumpAndSettle();

      expect(find.text('Employee ID or Email'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Sign In'));
      await tester.pump();
      expect(find.text('Enter Employee ID or email'), findsOneWidget);
    });

    testWidgets('renders PendingApprovalScreen with employee details',
        (tester) async {
      final storage = _InMemoryTokenStorage();
      final api = ApiClient(
        baseUrl: 'http://localhost:3000/api/v1',
        tokenStorage: storage,
      );
      final controller = AuthController(api, storage);
      controller.state = const AuthState(
        isInitializing: false,
        user: AuthUser(
          id: 'u-1',
          employeeId: '8901',
          email: '8901@company.com',
          fullName: 'Aarav',
          status: 'PENDING',
          emailVerified: true,
          roles: ['USER'],
        ),
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authControllerProvider.overrideWith((_) => controller),
          ],
          child: MaterialApp(
            theme: AppTheme.light(),
            home: const PendingApprovalScreen(),
          ),
        ),
      );

      expect(find.text('Pending Administrator Approval'), findsOneWidget);
      expect(find.textContaining('8901'), findsOneWidget);
    });
  });
}
