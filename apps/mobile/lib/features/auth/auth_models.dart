class AuthUser {
  const AuthUser({
    required this.id,
    required this.employeeId,
    required this.email,
    required this.fullName,
    required this.status,
    required this.emailVerified,
    required this.roles,
    this.adminTier,
  });

  final String id;
  final String employeeId;
  final String email;
  final String fullName;
  final String status;
  final bool emailVerified;
  final List<String> roles;
  final String? adminTier;

  bool get isApproved => status == 'APPROVED';
  bool get isAdmin => roles.contains('ADMIN') || roles.contains('SUPER_ADMIN');

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: json['id'] as String,
      employeeId: json['employeeId'] as String,
      email: json['email'] as String,
      fullName: json['fullName'] as String,
      status: json['status'] as String,
      emailVerified: (json['emailVerified'] as bool?) ?? false,
      roles: ((json['roles'] as List<dynamic>?) ?? const ['USER'])
          .map((e) => e.toString())
          .toList(),
      adminTier: json['adminTier'] as String?,
    );
  }
}
