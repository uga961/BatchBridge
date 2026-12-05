CREATE TABLE `ad_hoc_contributions` (
	`id` text PRIMARY KEY NOT NULL,
	`lender_user_id` text NOT NULL,
	`contribution_date` text NOT NULL,
	`participation_id` text NOT NULL,
	`offered_amount_paise` integer NOT NULL,
	`remaining_amount_paise` integer NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`participation_id`) REFERENCES `daily_participation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_ad_hoc_offered_pos" CHECK("ad_hoc_contributions"."offered_amount_paise" > 0),
	CONSTRAINT "chk_ad_hoc_remaining_bounds" CHECK("ad_hoc_contributions"."remaining_amount_paise" >= 0 AND "ad_hoc_contributions"."remaining_amount_paise" <= "ad_hoc_contributions"."offered_amount_paise")
);
--> statement-breakpoint
CREATE INDEX `idx_ad_hoc_date_status` ON `ad_hoc_contributions` (`contribution_date`,`status`);--> statement-breakpoint
CREATE TABLE `admin_users` (
	`user_id` text PRIMARY KEY NOT NULL,
	`admin_tier` text NOT NULL,
	`permissions_json` text DEFAULT '[]' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `allocation_events` (
	`id` text PRIMARY KEY NOT NULL,
	`allocation_id` text,
	`draw_session_id` text,
	`lender_user_id` text NOT NULL,
	`collector_user_id` text,
	`allocation_date` text NOT NULL,
	`event_type` text NOT NULL,
	`amount_paise` integer NOT NULL,
	`currency` text DEFAULT 'INR' NOT NULL,
	`previous_balance_paise` integer NOT NULL,
	`new_balance_paise` integer NOT NULL,
	`confirmation_status` text NOT NULL,
	`initiating_user_id` text NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`allocation_id`) REFERENCES `allocations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`draw_session_id`) REFERENCES `draw_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`collector_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`initiating_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_allocation_events_allocation` ON `allocation_events` (`allocation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_allocation_events_date_lender` ON `allocation_events` (`allocation_date`,`lender_user_id`);--> statement-breakpoint
CREATE TABLE `allocations` (
	`id` text PRIMARY KEY NOT NULL,
	`allocation_date` text NOT NULL,
	`source_type` text NOT NULL,
	`draw_session_id` text,
	`lender_user_id` text NOT NULL,
	`collector_user_id` text NOT NULL,
	`lender_availability_id` text,
	`ad_hoc_contribution_id` text,
	`collection_request_id` text,
	`offered_amount_paise` integer NOT NULL,
	`accepted_amount_paise` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'DRAWN' NOT NULL,
	`preferred_time` text NOT NULL,
	`release_window` text DEFAULT 'INITIAL' NOT NULL,
	`reassignment_count` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`draw_session_id`) REFERENCES `draw_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`collector_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lender_availability_id`) REFERENCES `lender_availability`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ad_hoc_contribution_id`) REFERENCES `ad_hoc_contributions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`collection_request_id`) REFERENCES `collection_requests`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_allocations_offered_pos" CHECK("allocations"."offered_amount_paise" > 0),
	CONSTRAINT "chk_allocations_accepted_nonneg" CHECK("allocations"."accepted_amount_paise" >= 0),
	CONSTRAINT "chk_allocations_distinct_parties" CHECK("allocations"."lender_user_id" != "allocations"."collector_user_id")
);
--> statement-breakpoint
CREATE INDEX `idx_allocations_date_status` ON `allocations` (`allocation_date`,`status`);--> statement-breakpoint
CREATE INDEX `idx_allocations_collector_date` ON `allocations` (`collector_user_id`,`allocation_date`);--> statement-breakpoint
CREATE INDEX `idx_allocations_lender_date` ON `allocations` (`lender_user_id`,`allocation_date`);--> statement-breakpoint
CREATE TABLE `app_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text DEFAULT 'ANDROID' NOT NULL,
	`version_name` text NOT NULL,
	`version_code` integer NOT NULL,
	`min_supported_version_code` integer NOT NULL,
	`release_notes` text NOT NULL,
	`download_url` text NOT NULL,
	`is_mandatory_update` integer DEFAULT false NOT NULL,
	`published_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_app_versions_code` ON `app_versions` (`platform`,`version_code`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text,
	`actor_role` text NOT NULL,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`reason` text,
	`before_json` text,
	`after_json` text,
	`request_id` text,
	`ip_address` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_audit_logs_entity` ON `audit_logs` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_created` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `background_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`job_type` text NOT NULL,
	`job_key` text NOT NULL,
	`run_for_date` text NOT NULL,
	`scheduled_at` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 5 NOT NULL,
	`locked_by` text,
	`locked_until` text,
	`last_error` text,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`started_at` text,
	`completed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_background_jobs_key` ON `background_jobs` (`job_key`);--> statement-breakpoint
CREATE INDEX `idx_background_jobs_due` ON `background_jobs` (`status`,`scheduled_at`);--> statement-breakpoint
CREATE TABLE `collection_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`collector_user_id` text NOT NULL,
	`participation_date` text NOT NULL,
	`participation_id` text NOT NULL,
	`requested_amount_paise` integer NOT NULL,
	`allocated_amount_paise` integer DEFAULT 0 NOT NULL,
	`preferred_time` text NOT NULL,
	`notes` text,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`collector_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`participation_id`) REFERENCES `daily_participation`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chk_collection_req_amount_pos" CHECK("collection_requests"."requested_amount_paise" > 0),
	CONSTRAINT "chk_collection_req_allocated_bounds" CHECK("collection_requests"."allocated_amount_paise" >= 0 AND "collection_requests"."allocated_amount_paise" <= "collection_requests"."requested_amount_paise")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_collection_requests_user_date` ON `collection_requests` (`collector_user_id`,`participation_date`);--> statement-breakpoint
CREATE INDEX `idx_collection_requests_date_status` ON `collection_requests` (`participation_date`,`status`);--> statement-breakpoint
CREATE TABLE `contribution_records` (
	`id` text PRIMARY KEY NOT NULL,
	`lender_user_id` text NOT NULL,
	`contribution_date` text NOT NULL,
	`source_type` text NOT NULL,
	`source_id` text NOT NULL,
	`total_offered_paise` integer NOT NULL,
	`total_allocated_paise` integer DEFAULT 0 NOT NULL,
	`total_confirmed_paise` integer DEFAULT 0 NOT NULL,
	`remaining_paise` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_contrib_rec_remaining_nonneg" CHECK("contribution_records"."remaining_paise" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_contribution_records_source` ON `contribution_records` (`source_type`,`source_id`);--> statement-breakpoint
CREATE TABLE `cooldown_history` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`calculated_for_date` text NOT NULL,
	`draw_session_id` text,
	`eligible_collectors_count` integer NOT NULL,
	`daily_slots_count` integer NOT NULL,
	`rotation_cycle` integer NOT NULL,
	`cooldown_days` integer NOT NULL,
	`last_completed_allocation_date` text,
	`cooldown_until_date` text,
	`is_in_cooldown` integer NOT NULL,
	`fallback_applied` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`draw_session_id`) REFERENCES `draw_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_cooldown_history_user_date` ON `cooldown_history` (`user_id`,`calculated_for_date`);--> statement-breakpoint
CREATE TABLE `daily_collector_lender_locks` (
	`collector_user_id` text NOT NULL,
	`allocation_date` text NOT NULL,
	`lender_user_id` text NOT NULL,
	`active_allocation_count` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`collector_user_id`, `allocation_date`),
	FOREIGN KEY (`collector_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_lock_count_pos" CHECK("daily_collector_lender_locks"."active_allocation_count" >= 1)
);
--> statement-breakpoint
CREATE TABLE `daily_participation` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`participation_date` text NOT NULL,
	`role` text NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`locked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_daily_participation_user_date` ON `daily_participation` (`user_id`,`participation_date`);--> statement-breakpoint
CREATE INDEX `idx_daily_participation_date_role` ON `daily_participation` (`participation_date`,`role`);--> statement-breakpoint
CREATE TABLE `disputes` (
	`id` text PRIMARY KEY NOT NULL,
	`allocation_id` text NOT NULL,
	`raised_by_user_id` text NOT NULL,
	`dispute_type` text NOT NULL,
	`description` text NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`resolution_notes` text,
	`resolved_by_admin_id` text,
	`resolved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`allocation_id`) REFERENCES `allocations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`raised_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resolved_by_admin_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_disputes_status` ON `disputes` (`status`);--> statement-breakpoint
CREATE TABLE `draw_candidates` (
	`id` text PRIMARY KEY NOT NULL,
	`draw_session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`is_eligible` integer NOT NULL,
	`exclusion_reason` text,
	`fairness_score` integer,
	`days_since_last_collection` integer,
	`completed_collections_count` integer DEFAULT 0 NOT NULL,
	`cooldown_until_date` text,
	`snapshot_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`draw_session_id`) REFERENCES `draw_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_draw_candidates_session_user` ON `draw_candidates` (`draw_session_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `draw_results` (
	`id` text PRIMARY KEY NOT NULL,
	`draw_session_id` text NOT NULL,
	`slot_order` integer NOT NULL,
	`lender_user_id` text NOT NULL,
	`lender_availability_id` text NOT NULL,
	`collector_user_id` text,
	`offered_amount_paise` integer DEFAULT 0 NOT NULL,
	`selection_source` text NOT NULL,
	`priority_rank_used` integer,
	`fairness_score_used` integer,
	`decision_reason` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`draw_session_id`) REFERENCES `draw_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lender_availability_id`) REFERENCES `lender_availability`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`collector_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_draw_results_session` ON `draw_results` (`draw_session_id`,`slot_order`);--> statement-breakpoint
CREATE TABLE `draw_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`draw_date` text NOT NULL,
	`scheduled_at` text NOT NULL,
	`started_at` text,
	`completed_at` text,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`total_lenders` integer DEFAULT 0 NOT NULL,
	`total_lender_capacity_paise` integer DEFAULT 0 NOT NULL,
	`total_eligible_collectors` integer DEFAULT 0 NOT NULL,
	`assigned_count` integer DEFAULT 0 NOT NULL,
	`unallocated_lender_paise` integer DEFAULT 0 NOT NULL,
	`algorithm_version` text DEFAULT '1.0.0' NOT NULL,
	`seed_commitment_hash` text,
	`encrypted_seed_payload` text,
	`notes` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_draw_sessions_date` ON `draw_sessions` (`draw_date`);--> statement-breakpoint
CREATE TABLE `idempotency_records` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`operation` text NOT NULL,
	`user_id` text NOT NULL,
	`request_hash` text NOT NULL,
	`response_status` integer NOT NULL,
	`response_body_json` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_idempotency_key_op_user` ON `idempotency_records` (`idempotency_key`,`operation`,`user_id`);--> statement-breakpoint
CREATE TABLE `invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`allocation_id` text NOT NULL,
	`draw_session_id` text,
	`invitation_type` text NOT NULL,
	`lender_user_id` text NOT NULL,
	`collector_user_id` text NOT NULL,
	`allocation_date` text NOT NULL,
	`offered_amount_paise` integer NOT NULL,
	`expires_at` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`responded_at` text,
	`decline_reason` text,
	`attempt_number` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`allocation_id`) REFERENCES `allocations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`draw_session_id`) REFERENCES `draw_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`collector_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_invitations_collector_status` ON `invitations` (`collector_user_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_invitations_status_expires` ON `invitations` (`status`,`expires_at`);--> statement-breakpoint
CREATE TABLE `lender_availability` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`participation_date` text NOT NULL,
	`participation_id` text NOT NULL,
	`schedule_id` text,
	`declared_amount_paise` integer NOT NULL,
	`remaining_amount_paise` integer NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`priority_snapshot_json` text,
	`frozen_at` text,
	`withdrawn_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`participation_id`) REFERENCES `daily_participation`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`schedule_id`) REFERENCES `lender_schedules`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_lender_avail_declared_pos" CHECK("lender_availability"."declared_amount_paise" > 0),
	CONSTRAINT "chk_lender_avail_remaining_bounds" CHECK("lender_availability"."remaining_amount_paise" >= 0 AND "lender_availability"."remaining_amount_paise" <= "lender_availability"."declared_amount_paise")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_lender_availability_user_date` ON `lender_availability` (`user_id`,`participation_date`);--> statement-breakpoint
CREATE INDEX `idx_lender_availability_date_status` ON `lender_availability` (`participation_date`,`status`);--> statement-breakpoint
CREATE TABLE `lender_priority` (
	`id` text PRIMARY KEY NOT NULL,
	`lender_user_id` text NOT NULL,
	`target_collector_user_id` text NOT NULL,
	`rank_order` integer NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`lender_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_collector_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chk_lender_priority_rank_pos" CHECK("lender_priority"."rank_order" > 0),
	CONSTRAINT "chk_lender_priority_not_self" CHECK("lender_priority"."lender_user_id" != "lender_priority"."target_collector_user_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_lender_priority_pair` ON `lender_priority` (`lender_user_id`,`target_collector_user_id`);--> statement-breakpoint
CREATE INDEX `idx_lender_priority_lender_rank` ON `lender_priority` (`lender_user_id`,`rank_order`);--> statement-breakpoint
CREATE TABLE `lender_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`amount_paise` integer NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chk_lender_schedules_amount_pos" CHECK("lender_schedules"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_lender_schedules_user_status` ON `lender_schedules` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `notification_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`fcm_token` text NOT NULL,
	`platform` text DEFAULT 'ANDROID' NOT NULL,
	`device_name` text,
	`app_version` text,
	`is_active` integer DEFAULT true NOT NULL,
	`last_seen_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_notification_devices_token` ON `notification_devices` (`fcm_token`);--> statement-breakpoint
CREATE INDEX `idx_notification_devices_user` ON `notification_devices` (`user_id`,`is_active`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`event_type` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`deep_link` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`is_read` integer DEFAULT false NOT NULL,
	`read_at` text,
	`fcm_status` text DEFAULT 'PENDING' NOT NULL,
	`fcm_sent_at` text,
	`expires_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_notifications_dedupe` ON `notifications` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `idx_notifications_user_read` ON `notifications` (`user_id`,`is_read`,`created_at`);--> statement-breakpoint
CREATE TABLE `registration_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`submitted_at` text NOT NULL,
	`reviewed_by` text,
	`reviewed_at` text,
	`decision` text DEFAULT 'PENDING' NOT NULL,
	`notes` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_registration_requests_user` ON `registration_requests` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_registration_requests_decision` ON `registration_requests` (`decision`);--> statement-breakpoint
CREATE TABLE `system_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`value_type` text NOT NULL,
	`description` text NOT NULL,
	`updated_by` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `transfer_confirmations` (
	`id` text PRIMARY KEY NOT NULL,
	`allocation_id` text NOT NULL,
	`confirming_user_id` text NOT NULL,
	`party_role` text NOT NULL,
	`confirmed_amount_paise` integer NOT NULL,
	`confirmation_method` text DEFAULT 'IN_APP' NOT NULL,
	`note` text,
	`confirmed_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`allocation_id`) REFERENCES `allocations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`confirming_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_transfer_conf_amount_pos" CHECK("transfer_confirmations"."confirmed_amount_paise" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_transfer_conf_alloc_role` ON `transfer_confirmations` (`allocation_id`,`party_role`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_transfer_conf_alloc_user` ON `transfer_confirmations` (`allocation_id`,`confirming_user_id`);--> statement-breakpoint
CREATE TABLE `user_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`granted_by` text,
	`granted_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`granted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_user_roles_user_role` ON `user_roles` (`user_id`,`role`);--> statement-breakpoint
CREATE TABLE `user_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`refresh_token_hash` text NOT NULL,
	`token_family_id` text NOT NULL,
	`device_info` text,
	`ip_address` text,
	`expires_at` text NOT NULL,
	`rotated_at` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_user_sessions_refresh_hash` ON `user_sessions` (`refresh_token_hash`);--> statement-breakpoint
CREATE INDEX `idx_user_sessions_user_family` ON `user_sessions` (`user_id`,`token_family_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`email` text NOT NULL,
	`full_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`email_verified_at` text,
	`approved_by` text,
	`approved_at` text,
	`rejection_reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_users_employee_id` ON `users` (`employee_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_users_email` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `idx_users_status` ON `users` (`status`);--> statement-breakpoint
CREATE TABLE `verification_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_type` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`consumed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_verification_tokens_hash` ON `verification_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_verification_tokens_user_type` ON `verification_tokens` (`user_id`,`token_type`);