import 'package:intl/intl.dart';

class MoneyAndDate {
  MoneyAndDate._();

  static const int defaultDailyAllowancePaise = 20000;

  /// Formats integer paise to INR string strictly without floating point math.
  static String formatPaise(int paise) {
    final sign = paise < 0 ? '-' : '';
    final abs = paise.abs();
    final rupees = abs ~/ 100;
    final rem = (abs % 100).toString().padLeft(2, '0');
    return '$sign₹$rupees.$rem';
  }

  /// Formats integer paise to compact whole-rupee label when exact (e.g. ₹200).
  static String formatPaiseCompact(int paise) {
    if (paise % 100 == 0) {
      return '₹${paise ~/ 100}';
    }
    return formatPaise(paise);
  }

  /// BatchBridge operates strictly Monday through Friday.
  static bool isOperatingWeekday(DateTime date) {
    return date.weekday >= DateTime.monday && date.weekday <= DateTime.friday;
  }

  static String toIsoDate(DateTime date) {
    return DateFormat('yyyy-MM-dd').format(date);
  }

  static DateTime nextOperatingWeekday(DateTime from) {
    var cursor = from.add(const Duration(days: 1));
    while (!isOperatingWeekday(cursor)) {
      cursor = cursor.add(const Duration(days: 1));
    }
    return cursor;
  }

  static int countOperatingWeekdays(DateTime start, DateTime end) {
    var count = 0;
    var cursor = DateTime(start.year, start.month, start.day);
    final last = DateTime(end.year, end.month, end.day);
    while (!cursor.isAfter(last)) {
      if (isOperatingWeekday(cursor)) count++;
      cursor = cursor.add(const Duration(days: 1));
    }
    return count;
  }
}
