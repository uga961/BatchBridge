import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/utils/money_and_date.dart';
import '../../shared/widgets/brand_widgets.dart';
import '../auth/auth_provider.dart';

class HistoryTab extends ConsumerStatefulWidget {
  const HistoryTab({super.key});

  @override
  ConsumerState<HistoryTab> createState() => _HistoryTabState();
}

class _HistoryTabState extends ConsumerState<HistoryTab> {
  bool _loading = true;
  List<Map<String, dynamic>> _allocations = [];
  List<Map<String, dynamic>> _events = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await ref.read(apiClientProvider).dio.get('/history');
      final data = res.data['data'] as Map<String, dynamic>;
      setState(() {
        _allocations = List<Map<String, dynamic>>.from(
          data['allocations'] as List,
        );
        _events = List<Map<String, dynamic>>.from(
          data['ledgerEvents'] as List,
        );
        _loading = false;
      });
    } catch (_) {
      setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (_loading) return const Center(child: CircularProgressIndicator());

    if (_allocations.isEmpty && _events.isEmpty) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: EmptyStateCard(
            icon: Icons.history,
            title: 'No history yet',
            subtitle: 'Your lending, collection, and confirmation ledger appears here.',
          ),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            'Allocations (${_allocations.length})',
            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          ..._allocations.map((a) {
            final amt = (a['acceptedAmountPaise'] as int) > 0
                ? (a['acceptedAmountPaise'] as int)
                : (a['offeredAmountPaise'] as int);
            return Card(
              child: ListTile(
                title: Text(
                  '${a['allocationDate']} • ${MoneyAndDate.formatPaiseCompact(amt)}',
                ),
                subtitle: Text('${a['sourceType']} • ${a['preferredTime']}'),
                trailing: StatusBadge(label: a['status'] as String),
              ),
            );
          }),
          const SizedBox(height: 16),
          Text(
            'Immutable Ledger Events (${_events.length})',
            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          ..._events.map((e) => Card(
                child: ListTile(
                  leading: const Icon(Icons.receipt_long),
                  title: Text('${e['eventType']}'),
                  subtitle: Text(
                    '${e['allocationDate']} • ${MoneyAndDate.formatPaiseCompact(e['amountPaise'] as int)} • ${e['confirmationStatus']}',
                  ),
                ),
              )),
        ],
      ),
    );
  }
}
