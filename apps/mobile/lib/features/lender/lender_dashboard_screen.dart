import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/utils/money_and_date.dart';
import '../../shared/widgets/brand_widgets.dart';
import '../auth/auth_provider.dart';

class LenderDashboardTab extends ConsumerStatefulWidget {
  const LenderDashboardTab({super.key});

  @override
  ConsumerState<LenderDashboardTab> createState() => _LenderDashboardTabState();
}

class _LenderDashboardTabState extends ConsumerState<LenderDashboardTab> {
  bool _loading = true;
  String? _error;
  int _selectedRupees = 200;
  final DateTime _singleDate = MoneyAndDate.isOperatingWeekday(DateTime.now())
      ? MoneyAndDate.nextOperatingWeekday(DateTime.now())
      : MoneyAndDate.nextOperatingWeekday(DateTime.now());
  DateTimeRange? _calendarRange;

  Map<String, dynamic>? _currentAvailability;
  List<Map<String, dynamic>> _schedules = [];
  List<Map<String, dynamic>> _priorities = [];
  List<Map<String, dynamic>> _assignments = [];

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      final dateStr = MoneyAndDate.toIsoDate(_singleDate);
      final results = await Future.wait<Response<dynamic>>([
        api.dio.get('/availability/$dateStr'),
        api.dio.get('/lenders/schedules'),
        api.dio.get('/lenders/priorities'),
        api.dio.get('/lenders/assignments'),
      ]);
      setState(() {
        _currentAvailability =
            results[0].data['data']['availability'] as Map<String, dynamic>?;
        _schedules = List<Map<String, dynamic>>.from(
          results[1].data['data']['schedules'] as List,
        );
        _priorities = List<Map<String, dynamic>>.from(
          results[2].data['data']['priorities'] as List,
        );
        _assignments = List<Map<String, dynamic>>.from(
          results[3].data['data']['assignments'] as List,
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

  Future<void> _declareSingleDay() async {
    final api = ref.read(apiClientProvider);
    final dateStr = MoneyAndDate.toIsoDate(_singleDate);
    try {
      await api.dio.put(
        '/availability/$dateStr',
        data: {'amountPaise': _selectedRupees * 100},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Offered ₹$_selectedRupees for $dateStr')),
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

  Future<void> _pickLendUntilCalendar() async {
    final now = DateTime.now();
    final firstValid = MoneyAndDate.isOperatingWeekday(now)
        ? now
        : MoneyAndDate.nextOperatingWeekday(now);
    final picked = await showDatePicker(
      context: context,
      initialDate: _calendarRange?.end ?? firstValid,
      firstDate: firstValid,
      lastDate: firstValid.add(const Duration(days: 60)),
      helpText: 'Lend Until Date (Weekdays Mon–Fri)',
      selectableDayPredicate: MoneyAndDate.isOperatingWeekday,
    );
    if (picked == null) return;

    setState(() {
      _calendarRange = DateTimeRange(start: firstValid, end: picked);
    });

    final api = ref.read(apiClientProvider);
    try {
      final res = await api.dio.post(
        '/lenders/schedules',
        data: {
          'startDate': MoneyAndDate.toIsoDate(firstValid),
          'endDate': MoneyAndDate.toIsoDate(picked),
          'amountPaise': _selectedRupees * 100,
        },
      );
      final reserved =
          (res.data['data']['reservedDates'] as List<dynamic>).length;
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Lender schedule reserved across $reserved weekday(s) until ${MoneyAndDate.toIsoDate(picked)}',
            ),
          ),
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

  Future<void> _cancelSchedule(String scheduleId) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.delete('/lenders/schedules/$scheduleId');
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiClient.parseError(e).message)),
        );
      }
    }
  }

  Future<void> _openPrioritySearchDialog() async {
    final api = ref.read(apiClientProvider);
    try {
      final res = await api.dio.get('/users/approved');
      final candidates = List<Map<String, dynamic>>.from(
        res.data['data']['users'] as List,
      );
      if (!mounted) return;
      final selected = await showDialog<Map<String, dynamic>>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Add Preferred Collector'),
          content: SizedBox(
            width: double.maxFinite,
            height: 300,
            child: candidates.isEmpty
                ? const Center(child: Text('No approved batchmates found.'))
                : ListView.builder(
                    itemCount: candidates.length,
                    itemBuilder: (_, idx) {
                      final u = candidates[idx];
                      return ListTile(
                        leading: CircleAvatar(child: Text('${idx + 1}')),
                        title: Text(u['fullName'] as String),
                        subtitle: Text('ID: ${u['employeeId']}'),
                        onTap: () => Navigator.of(ctx).pop(u),
                      );
                    },
                  ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Close'),
            ),
          ],
        ),
      );
      if (selected != null) {
        final already = _priorities.any(
          (p) => p['targetCollectorUserId'] == selected['id'],
        );
        if (!already) {
          final updated = [
            ..._priorities,
            {
              'targetCollectorUserId': selected['id'],
              'employeeId': selected['employeeId'],
              'fullName': selected['fullName'],
            },
          ];
          await _savePriorities(updated);
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiClient.parseError(e).message)),
        );
      }
    }
  }

  Future<void> _savePriorities(List<Map<String, dynamic>> list) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.put(
        '/lenders/priorities',
        data: {
          'priorities': [
            for (var i = 0; i < list.length; i++)
              {
                'targetCollectorUserId': list[i]['targetCollectorUserId'],
                'rankOrder': i + 1,
              },
          ],
        },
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

  Future<void> _confirmSent(String allocationId) async {
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post('/confirmations/$allocationId/lender');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Lender transfer confirmation recorded')),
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

  Future<void> _createAdHoc() async {
    final api = ref.read(apiClientProvider);
    final dateStr = MoneyAndDate.toIsoDate(_singleDate);
    try {
      await api.dio.post(
        '/contributions/ad-hoc',
        data: {
          'contributionDate': dateStr,
          'amountPaise': _selectedRupees * 100,
        },
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Ad-hoc ₹$_selectedRupees created for $dateStr')),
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
          title: 'Could not load lender view',
          subtitle: _error!,
          action: FilledButton(onPressed: _loadAll, child: const Text('Retry')),
        ),
      );
    }

    final dateStr = MoneyAndDate.toIsoDate(_singleDate);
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
                        'Daily Lender Offer (Mon–Fri)',
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      StatusBadge(
                        label: (_currentAvailability?['status'] as String?) ??
                            'NOT SET',
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text('Target weekday: $dateStr (Freeze at 5:00 PM IST prev. operating day)'),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    children: [50, 100, 150, 200].map((r) {
                      return ChoiceChip(
                        label: Text('₹$r'),
                        selected: _selectedRupees == r,
                        onSelected: (_) => setState(() => _selectedRupees = r),
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: FilledButton.icon(
                          onPressed: _declareSingleDay,
                          icon: const Icon(Icons.volunteer_activism),
                          label: Text('Offer ₹$_selectedRupees ($dateStr)'),
                        ),
                      ),
                      const SizedBox(width: 8),
                      OutlinedButton.icon(
                        onPressed: _createAdHoc,
                        icon: const Icon(Icons.flash_on),
                        label: const Text('Ad-Hoc'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  OutlinedButton.icon(
                    onPressed: _pickLendUntilCalendar,
                    icon: const Icon(Icons.date_range),
                    label: Text(
                      _calendarRange == null
                          ? 'Lend Until Date (Calendar)'
                          : 'Until ${MoneyAndDate.toIsoDate(_calendarRange!.end)} (${MoneyAndDate.countOperatingWeekdays(_calendarRange!.start, _calendarRange!.end)} weekdays)',
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (_schedules.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              'Calendar Lending Schedules',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            ..._schedules.map((s) {
              final amt = MoneyAndDate.formatPaiseCompact(s['amountPaise'] as int);
              return Card(
                child: ListTile(
                  leading: const Icon(Icons.event_repeat),
                  title: Text('${s['startDate']} → ${s['endDate']} ($amt/day)'),
                  subtitle: Text('Status: ${s['status']}'),
                  trailing: s['status'] == 'ACTIVE'
                      ? IconButton(
                          icon: const Icon(Icons.cancel_outlined),
                          tooltip: 'Cancel future days',
                          onPressed: () => _cancelSchedule(s['id'] as String),
                        )
                      : null,
                ),
              );
            }),
          ],
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                'Preferred Collectors (Priority)',
                style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
              ),
              TextButton.icon(
                onPressed: _openPrioritySearchDialog,
                icon: const Icon(Icons.person_add_alt_1),
                label: const Text('Add'),
              ),
            ],
          ),
          if (_priorities.isEmpty)
            const EmptyStateCard(
              icon: Icons.format_list_numbered,
              title: 'No priority collectors configured',
              subtitle:
                  'Add preferred batchmates or leave empty for pure fairness rotation.',
            )
          else
            Card(
              child: ReorderableListView.builder(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                itemCount: _priorities.length,
                onReorderItem: (oldIndex, newIndex) async {
                  final copy = [..._priorities];
                  final item = copy.removeAt(oldIndex);
                  copy.insert(newIndex, item);
                  await _savePriorities(copy);
                },
                itemBuilder: (_, idx) {
                  final p = _priorities[idx];
                  return ListTile(
                    key: ValueKey(p['targetCollectorUserId']),
                    leading: CircleAvatar(child: Text('${idx + 1}')),
                    title: Text(p['fullName'] as String),
                    subtitle: Text('Employee ID: ${p['employeeId']}'),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        IconButton(
                          icon: const Icon(Icons.delete_outline),
                          onPressed: () async {
                            final copy = [..._priorities]..removeAt(idx);
                            await _savePriorities(copy);
                          },
                        ),
                        const Icon(Icons.drag_handle),
                      ],
                    ),
                  );
                },
              ),
            ),
          const SizedBox(height: 16),
          Text(
            'Assigned Collectors & Confirmations',
            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          if (_assignments.isEmpty)
            const EmptyStateCard(
              icon: Icons.people_outline,
              title: 'No assignments yet',
              subtitle: 'Matched collectors appear here after the 8:00 PM IST draw.',
            )
          else
            ..._assignments.map((a) {
              final amtPaise = (a['acceptedAmountPaise'] as int) > 0
                  ? (a['acceptedAmountPaise'] as int)
                  : (a['offeredAmountPaise'] as int);
              final status = a['status'] as String;
              final canConfirm =
                  status == 'TRANSFER_PENDING' || status == 'COLLECTOR_CONFIRMED';
              return Card(
                child: ListTile(
                  title: Text(
                    '${a['collectorFullName']} (${a['collectorEmployeeId']})',
                  ),
                  subtitle: Text(
                    '${a['allocationDate']} • ${MoneyAndDate.formatPaiseCompact(amtPaise)} • $status',
                  ),
                  trailing: canConfirm
                      ? FilledButton.tonal(
                          onPressed: () => _confirmSent(a['id'] as String),
                          child: const Text('Confirm Sent'),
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
