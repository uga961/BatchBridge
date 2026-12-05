import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/money_and_date.dart';
import '../../shared/widgets/brand_widgets.dart';
import '../auth/auth_provider.dart';

class AdminDashboardTab extends ConsumerStatefulWidget {
  const AdminDashboardTab({super.key});

  @override
  ConsumerState<AdminDashboardTab> createState() => _AdminDashboardTabState();
}

class _AdminDashboardTabState extends ConsumerState<AdminDashboardTab> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _pendingUsers = [];
  List<Map<String, dynamic>> _disputes = [];
  List<Map<String, dynamic>> _jobs = [];
  Map<String, dynamic>? _reconciliation;
  final _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final api = ref.read(apiClientProvider);
    final dateStr = MoneyAndDate.toIsoDate(
      MoneyAndDate.nextOperatingWeekday(DateTime.now()),
    );
    try {
      final results = await Future.wait<Response<dynamic>>([
        api.dio.get('/admin/users', queryParameters: {
          if (_searchCtrl.text.trim().isNotEmpty) 'q': _searchCtrl.text.trim(),
        }),
        api.dio.get('/admin/disputes'),
        api.dio.get('/admin/jobs'),
        api.dio.get('/admin/reconciliation/$dateStr'),
      ]);
      setState(() {
        _pendingUsers = List<Map<String, dynamic>>.from(
          results[0].data['data']['users'] as List,
        );
        _disputes = List<Map<String, dynamic>>.from(
          results[1].data['data']['disputes'] as List,
        );
        _jobs = List<Map<String, dynamic>>.from(
          results[2].data['data']['jobs'] as List,
        );
        _reconciliation = results[3].data['data'] as Map<String, dynamic>;
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = ApiClient.parseError(e).message;
        _loading = false;
      });
    }
  }

  Future<void> _approveUser(String userId) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post('/admin/users/$userId/approve');
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiClient.parseError(e).message)),
        );
      }
    }
  }

  Future<void> _rejectUser(String userId) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post(
        '/admin/users/$userId/reject',
        data: {'reason': 'Rejected by administrator review'},
      );
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiClient.parseError(e).message)),
        );
      }
    }
  }

  Future<void> _triggerDraw() async {
    final api = ref.read(apiClientProvider);
    final dateStr = MoneyAndDate.toIsoDate(
      MoneyAndDate.nextOperatingWeekday(DateTime.now()),
    );
    try {
      await api.dio.post(
        '/admin/draws/$dateStr/trigger',
        data: {'reason': 'Manual admin operational trigger'},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Draw checked/executed for $dateStr')),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiClient.parseError(e).message)),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_error != null) {
      return Center(
        child: EmptyStateCard(
          icon: Icons.admin_panel_settings_outlined,
          title: 'Admin load failed',
          subtitle: _error!,
          action: FilledButton(onPressed: _loadAll, child: const Text('Retry')),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Daily Operations & Reconciliation',
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 8),
                  if (_reconciliation != null)
                    Text(
                      'Date ${_reconciliation!['date']} • Declared: '
                      '${MoneyAndDate.formatPaiseCompact(_reconciliation!['totalDeclaredPaise'] as int)} • '
                      'Balanced: ${_reconciliation!['balanced']}',
                    ),
                  const SizedBox(height: 12),
                  FilledButton.tonalIcon(
                    onPressed: _triggerDraw,
                    icon: const Icon(Icons.play_arrow),
                    label: const Text('Run / Verify Next Weekday Draw'),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _searchCtrl,
            decoration: InputDecoration(
              labelText: 'Search users by Employee ID or Name',
              suffixIcon: IconButton(
                icon: const Icon(Icons.search),
                onPressed: _loadAll,
              ),
            ),
            onSubmitted: (_) => _loadAll(),
          ),
          const SizedBox(height: 12),
          Text(
            'Users & Approvals (${_pendingUsers.length})',
            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          ..._pendingUsers.map((u) {
            final isPending = u['status'] == 'PENDING';
            return Card(
              child: ListTile(
                title: Text('${u['fullName']} (${u['employeeId']})'),
                subtitle: Text('${u['email']} • ${u['status']}'),
                trailing: isPending
                    ? Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            icon: const Icon(Icons.check_circle_outline),
                            onPressed: () => _approveUser(u['id'] as String),
                          ),
                          IconButton(
                            icon: const Icon(Icons.cancel_outlined),
                            onPressed: () => _rejectUser(u['id'] as String),
                          ),
                        ],
                      )
                    : StatusBadge(label: u['status'] as String),
              ),
            );
          }),
          if (_disputes.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              'Disputes (${_disputes.length})',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            ..._disputes.map((d) => Card(
                  child: ListTile(
                    title: Text('${d['disputeType']} • ${d['status']}'),
                    subtitle: Text(d['description'] as String),
                  ),
                )),
          ],
          const SizedBox(height: 16),
          Text(
            'Durable Background Jobs (${_jobs.length})',
            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          ..._jobs.take(10).map((j) => Card(
                child: ListTile(
                  title: Text('${j['jobType']} (${j['runForDate']})'),
                  subtitle: Text('Status: ${j['status']} • Attempts: ${j['attempts']}'),
                ),
              )),
        ],
      ),
    );
  }
}
