class AppConfig {
  AppConfig._();

  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://10.0.2.2:3000/api/v1',
  );

  static const String appName = 'BatchBridge';
  static const String tagline = 'A little from you. A lot for someone.';
}
