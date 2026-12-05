import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../features/auth/auth_provider.dart';
import '../../features/auth/auth_screens.dart';
import '../../features/dashboard/dashboard_screen.dart';
import '../../features/notifications/notifications_screen.dart';

final appRouterProvider = Provider<GoRouter>((ref) {
  final authState = ref.watch(authControllerProvider);

  return GoRouter(
    initialLocation: '/splash',
    redirect: (BuildContext context, GoRouterState state) {
      final loc = state.matchedLocation;

      if (authState.isInitializing) {
        return loc == '/splash' ? null : '/splash';
      }

      final publicRoutes = {
        '/onboarding',
        '/login',
        '/register',
        '/verify-email',
        '/forgot-password',
      };

      final user = authState.user;
      if (user == null) {
        return publicRoutes.contains(loc) ? null : '/onboarding';
      }

      if (!user.isApproved || !user.emailVerified) {
        if (loc == '/pending-approval' || loc == '/verify-email') return null;
        return '/pending-approval';
      }

      if (loc == '/splash' ||
          publicRoutes.contains(loc) ||
          loc == '/pending-approval') {
        return '/dashboard';
      }
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, _) => const SplashScreen()),
      GoRoute(path: '/onboarding', builder: (_, _) => const OnboardingScreen()),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/register', builder: (_, _) => const RegisterScreen()),
      GoRoute(
        path: '/verify-email',
        builder: (_, _) => const EmailVerificationScreen(),
      ),
      GoRoute(
        path: '/forgot-password',
        builder: (_, _) => const ForgotPasswordScreen(),
      ),
      GoRoute(
        path: '/pending-approval',
        builder: (_, _) => const PendingApprovalScreen(),
      ),
      GoRoute(path: '/dashboard', builder: (_, _) => const DashboardScreen()),
      GoRoute(
        path: '/notifications',
        builder: (_, _) => const NotificationsScreen(),
      ),
    ],
  );
});
