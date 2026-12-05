import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../admin/admin_dashboard_screen.dart';
import '../auth/auth_provider.dart';
import '../collector/collector_dashboard_screen.dart';
import '../history/history_screen.dart';
import '../lender/lender_dashboard_screen.dart';
import '../profile/profile_settings_screen.dart';

class DashboardScreen extends ConsumerStatefulWidget {
  const DashboardScreen({super.key});

  @override
  ConsumerState<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends ConsumerState<DashboardScreen> {
  int _selectedIndex = 0;

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authControllerProvider).user;
    final isAdmin = user?.isAdmin == true;

    final destinations = <NavigationDestination>[
      const NavigationDestination(
        icon: Icon(Icons.volunteer_activism_outlined),
        selectedIcon: Icon(Icons.volunteer_activism),
        label: 'Lender',
      ),
      const NavigationDestination(
        icon: Icon(Icons.account_balance_wallet_outlined),
        selectedIcon: Icon(Icons.account_balance_wallet),
        label: 'Collector',
      ),
      const NavigationDestination(
        icon: Icon(Icons.history_outlined),
        selectedIcon: Icon(Icons.history),
        label: 'History',
      ),
      if (isAdmin)
        const NavigationDestination(
          icon: Icon(Icons.admin_panel_settings_outlined),
          selectedIcon: Icon(Icons.admin_panel_settings),
          label: 'Admin',
        ),
      const NavigationDestination(
        icon: Icon(Icons.person_outline),
        selectedIcon: Icon(Icons.person),
        label: 'Profile',
      ),
    ];

    final pages = <Widget>[
      const LenderDashboardTab(),
      const CollectorDashboardTab(),
      const HistoryTab(),
      if (isAdmin) const AdminDashboardTab(),
      const ProfileSettingsTab(),
    ];

    final safeIdx = _selectedIndex >= pages.length ? 0 : _selectedIndex;

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: Image.asset(
                'assets/images/logo.webp',
                width: 28,
                height: 28,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => const Icon(Icons.handshake),
              ),
            ),
            const SizedBox(width: 10),
            const Text('BatchBridge'),
          ],
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.notifications_outlined),
            tooltip: 'Notifications',
            onPressed: () => context.push('/notifications'),
          ),
        ],
      ),
      body: IndexedStack(index: safeIdx, children: pages),
      bottomNavigationBar: NavigationBar(
        selectedIndex: safeIdx,
        destinations: destinations,
        onDestinationSelected: (idx) => setState(() => _selectedIndex = idx),
      ),
    );
  }
}
