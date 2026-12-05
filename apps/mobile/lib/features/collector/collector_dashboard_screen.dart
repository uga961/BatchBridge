import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/money_and_date.dart';
import '../../shared/widgets/brand_widgets.dart';
import '../auth/auth_provider.dart';

class CollectorDashboardTab extends ConsumerStatefulWidget {
  const CollectorDashboardTab({super.key});

  @override
  ConsumerState<CollectorDashboardTab> createState() =>
      _CollectorDashboardTabState();
}

class _CollectorDashboardTabState extends ConsumerState<CollectorDashboardTab> {
  bool _loading = true;
  String? _error;

  int _requestedRupees = 200;
  String _preferredTime = 'AFTERNOON';
  final _notesCtrl = TextEditingController();
  final DateTime _targetDate = MoneyAndDate.nextOperatingWeekday(DateTime.now());

  Map<String, dynamic>? _currentRequest;
  List<Map<String, dynamic>> _invitations = [];
  List<Map<String, dynamic>> _partialOffers = [];
  List<Map<String, dynamic>> _allocations = [];

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  @override
  void dispose() {
    _notesCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final api = ref.read(apiClientProvider);
    final dateStr = MoneyAndDate.toIsoDate(_targetDate);
    try {
      final results = await Future.wait<Response<dynamic>>([
        api.dio.get('/collectors/requests/$dateStr'),
        api.dio.get('/invitations'),
        api.dio.get('/collectors/offers/$dateStr'),
        api.dio.get('/collectors/allocations'),
      ]);
      setState(() {
        _currentRequest =
            results[0].data['data']['request'] as Map<String, dynamic>?;
        _invitations = List<Map<String, dynamic>>.from(
          results[1].data['data']['invitations'] as List,
        );
        _partialOffers = List<Map<String, dynamic>>.from(
          results[2].data['data']['offers'] as List,
        );
        _allocations = List<Map<String, dynamic>>.from(
          results[3].data['data']['allocations'] as List,
        );
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = ApiClient.parseError(e).message;
        _loading = false;
      });
    }
  }

  Future<void> _submitRequest() async {
    final api = ref.read(apiClientProvider);
    final dateStr = MoneyAndDate.toIsoDate(_targetDate);
    try {
      await api.dio.put(
        '/collectors/requests/$dateStr',
        data: {
          'requestedAmountPaise': _requestedRupees * 100,
          'preferredTime': _preferredTime,
          'notes': _notesCtrl.text.trim().isEmpty ? null : _notesCtrl.text.trim(),
        },
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Collection request saved for $dateStr')),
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

  Future<void> _withdrawRequest() async {
    final api = ref.read(apiClientProvider);
    final dateStr = MoneyAndDate.toIsoDate(_targetDate);
    try {
      await api.dio.delete('/collectors/requests/$dateStr');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Collection request withdrawn')),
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

  Future<void> _acceptInvitation(String invId) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post('/invitations/$invId/accept');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Invitation accepted!')),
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

  Future<void> _rejectInvitation(String invId) async {
    final reasonCtrl = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject Invitation'),
        content: TextField(
          controller: reasonCtrl,
          decoration: const InputDecoration(
            labelText: 'Optional reason',
            hintText: 'E.g. Not needed today',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Reject'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post(
        '/invitations/$invId/decline',
        data: {
          'reason': reasonCtrl.text.trim().isEmpty
              ? null
              : reasonCtrl.text.trim(),
        },
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Invitation rejected & slot reassigned')),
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

  Future<void> _claimPartial(String availabilityId) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post('/allocations/partial/$availabilityId/claim');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Partial offer claimed!')),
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

  Future<void> _confirmReceived(String allocationId) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post('/confirmations/$allocationId/collector');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Collector receipt confirmed')),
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
          icon: Icons.error_outline,
          title: 'Could not load collector view',
          subtitle: _error!,
          action: FilledButton(onPressed: _loadAll, child: const Text('Retry')),
        ),
      );
    }

    final dateStr = MoneyAndDate.toIsoDate(_targetDate);
    final pendingInvites =
        _invitations.where((i) => i['status'] == 'PENDING').toList();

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
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Request Allowance ($dateStr)',
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      StatusBadge(
                        label: (_currentRequest?['status'] as String?) ??
                            'NOT REQUESTED',
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    children: [50, 100, 130, 150, 200].map((r) {
                      return ChoiceChip(
                        label: Text('₹$r'),
                        selected: _requestedRupees == r,
                        onSelected: (_) => setState(() => _requestedRupees = r),
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 12),
                  SegmentedButton<String>(
                    segments: const [
                      ButtonSegment(value: 'MORNING', label: Text('Morning')),
                      ButtonSegment(value: 'AFTERNOON', label: Text('Afternoon')),
                      ButtonSegment(value: 'EVENING', label: Text('Evening')),
                    ],
                    selected: {_preferredTime},
                    onSelectionChanged: (s) =>
                        setState(() => _preferredTime = s.first),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _notesCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Optional Notes',
                      hintText: 'E.g. Lunch timing',
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: FilledButton(
                          onPressed: _submitRequest,
                          child: Text('Join Draw for ₹$_requestedRupees'),
                        ),
                      ),
                      if (_currentRequest != null &&
                          _currentRequest!['status'] == 'OPEN') ...[
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: _withdrawRequest,
                          child: const Text('Withdraw'),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'Invitations',
            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          if (pendingInvites.isEmpty)
            const EmptyStateCard(
              icon: Icons.mail_outline,
              title: 'No pending invitations',
              subtitle:
                  'Invitations arrive after the 8:00 PM IST draw (accept before 8:00 AM IST).',
            )
          else
            ...pendingInvites.map((inv) {
              final amt = MoneyAndDate.formatPaiseCompact(
                inv['offeredAmountPaise'] as int,
              );
              return Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Offer of $amt from ${inv['lenderFullName']} (${inv['lenderEmployeeId']})',
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text('Date: ${inv['allocationDate']} • Expires: ${inv['expiresAt']}'),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: FilledButton(
                              onPressed: () =>
                                  _acceptInvitation(inv['id'] as String),
                              child: const Text('Accept'),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: OutlinedButton(
                              onPressed: () =>
                                  _rejectInvitation(inv['id'] as String),
                              child: const Text('Reject'),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              );
            }),
          if (_partialOffers.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              'Released Partial Offers',
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 8),
            ..._partialOffers.map((o) {
              final amt = MoneyAndDate.formatPaiseCompact(
                o['remainingAmountPaise'] as int,
              );
              return Card(
                child: ListTile(
                  title: Text(
                    '$amt available from ${o['lenderFullName']} (${o['lenderEmployeeId']})',
                  ),
                  subtitle: Text('Date: ${o['participationDate']}'),
                  trailing: FilledButton.tonal(
                    onPressed: () =>
                        _claimPartial(o['availabilityId'] as String),
                    child: const Text('Claim'),
                  ),
                ),
              );
            }),
          ],
          const SizedBox(height: 16),
          Text(
            'My Allocations & Confirmations',
            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          if (_allocations.isEmpty)
            const EmptyStateCard(
              icon: Icons.account_balance_wallet_outlined,
              title: 'No collections yet',
              subtitle: 'Accepted allocations and transfer confirmations appear here.',
            )
          else
            ..._allocations.map((a) {
              final amt = (a['acceptedAmountPaise'] as int) > 0
                  ? (a['acceptedAmountPaise'] as int)
                  : (a['offeredAmountPaise'] as int);
              final status = a['status'] as String;
              final canConfirm =
                  status == 'TRANSFER_PENDING' || status == 'LENDER_CONFIRMED';
              return Card(
                child: ListTile(
                  title: Text(
                    '${MoneyAndDate.formatPaiseCompact(amt)} from ${a['lenderFullName']} (${a['lenderEmployeeId']})',
                  ),
                  subtitle: Text('${a['allocationDate']} • $status'),
                  trailing: canConfirm
                      ? FilledButton.tonal(
                          onPressed: () => _confirmReceived(a['id'] as String),
                          child: const Text('Confirm Received'),
                        )
                      : StatusBadge(label: status),
                ),
              );
            }),
        ],
      ),
    );
  }
}
