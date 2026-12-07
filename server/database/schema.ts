import { sql } from 'drizzle-orm'
import {
  type AnySQLiteColumn,
  blob,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex
} from 'drizzle-orm/sqlite-core'

const timestamp = (name: string) => integer(name)
  .notNull()
  .default(sql`(unixepoch() * 1000)`)

export const adminUsers = sqliteTable('admin_users', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role', { enum: ['super', 'organization'] }).notNull().default('super'),
  mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  lastLoginAt: integer('last_login_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('admin_users_username_unique').on(table.username),
  index('admin_users_role_active_idx').on(table.role, table.isActive),
  check('admin_users_role_check', sql`${table.role} in ('super', 'organization')`)
])

export const adminSessions = sqliteTable('admin_sessions', {
  id: text('id').primaryKey(),
  adminUserId: text('admin_user_id').notNull().references(() => adminUsers.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  csrfTokenHash: text('csrf_token_hash').notNull(),
  expiresAt: integer('expires_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('admin_sessions_token_hash_unique').on(table.tokenHash),
  index('admin_sessions_user_idx').on(table.adminUserId),
  index('admin_sessions_expires_idx').on(table.expiresAt)
])

export const sources = sqliteTable('sources', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  url: text('url').notNull(),
  platform: text('platform').notNull(),
  publisherName: text('publisher_name').notNull(),
  sourceLevel: text('source_level', { enum: ['A', 'B', 'C', 'D', 'E'] }).notNull(),
  isOfficial: integer('is_official', { mode: 'boolean' }).notNull().default(false),
  publishedAt: integer('published_at'),
  accessedAt: integer('accessed_at').notNull(),
  notes: text('notes'),
  status: text('status', { enum: ['active', 'unavailable', 'disputed'] }).notNull().default('active'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('sources_url_unique').on(table.url),
  index('sources_level_status_idx').on(table.sourceLevel, table.status),
  // 后台资料列表按 updated_at 倒序取第一页。没有这个索引时是「全表扫 + 临时 B 树
  // 排序」，10,685 行热读 12ms、冷读 300ms 级，同步 SQLite 期间事件循环停摆。
  index('sources_updated_idx').on(table.updatedAt),
  check('sources_level_check', sql`${table.sourceLevel} in ('A', 'B', 'C', 'D', 'E')`),
  check('sources_status_check', sql`${table.status} in ('active', 'unavailable', 'disputed')`)
])

export const places = sqliteTable('places', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull().default(''),
  scope: text('scope', { enum: ['campus', 'nearby'] }).notNull(),
  type: text('type').notNull(),
  category: text('category'),
  address: text('address'),
  campusArea: text('campus_area'),
  floor: text('floor'),
  room: text('room'),
  longitude: real('longitude'),
  latitude: real('latitude'),
  coordinateSystem: text('coordinate_system', { enum: ['WGS84', 'GCJ-02', 'BD-09'] }),
  coordinateVerification: text('coordinate_verification', {
    enum: ['missing', 'unverified', 'verified', 'rejected']
  }).notNull().default('missing'),
  coordinateVerifiedAt: integer('coordinate_verified_at'),
  coordinatePointRole: text('coordinate_point_role', {
    enum: ['site-point', 'main-entrance']
  }),
  sourceRawRef: text('source_raw_ref'),
  openingHours: text('opening_hours'),
  phone: text('phone'),
  website: text('website'),
  externalMapUrl: text('external_map_url'),
  isOfficial: integer('is_official', { mode: 'boolean' }).notNull().default(false),
  isFeatured: integer('is_featured', { mode: 'boolean' }).notNull().default(false),
  status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
  lastVerifiedAt: integer('last_verified_at'),
  publishedAt: integer('published_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('places_slug_unique').on(table.slug),
  index('places_public_list_idx').on(table.status, table.scope, table.type),
  index('places_category_idx').on(table.category),
  check('places_scope_check', sql`${table.scope} in ('campus', 'nearby')`),
  check('places_status_check', sql`${table.status} in ('draft', 'published', 'archived')`),
  check('places_crs_check', sql`${table.coordinateSystem} in ('WGS84', 'GCJ-02', 'BD-09')`),
  check('places_coordinate_verification_check', sql`${table.coordinateVerification} in ('missing', 'unverified', 'verified', 'rejected')`),
  check('places_longitude_check', sql`${table.longitude} is null or ${table.longitude} between -180 and 180`),
  check('places_latitude_check', sql`${table.latitude} is null or ${table.latitude} between -90 and 90`),
  check('places_coordinate_group_check', sql`(${table.longitude} is null and ${table.latitude} is null and ${table.coordinateSystem} is null) or (${table.longitude} is not null and ${table.latitude} is not null and ${table.coordinateSystem} is not null)`),
  check('places_verified_coordinate_check', sql`${table.coordinateVerification} != 'verified' or (${table.longitude} is not null and ${table.latitude} is not null and ${table.coordinateSystem} is not null)`),
  check('places_missing_coordinate_check', sql`${table.coordinateVerification} != 'missing' or (${table.longitude} is null and ${table.latitude} is null and ${table.coordinateSystem} is null)`)
])

export const placeCoordinateObservations = sqliteTable('place_coordinate_observations', {
  id: text('id').primaryKey(),
  clientObservationId: text('client_observation_id'),
  placeId: text('place_id').notNull().references(() => places.id, { onDelete: 'cascade' }),
  longitude: real('longitude').notNull(),
  latitude: real('latitude').notNull(),
  coordinateSystem: text('coordinate_system', { enum: ['WGS84', 'GCJ-02', 'BD-09'] }).notNull(),
  accuracyMeters: real('accuracy_meters').notNull(),
  sampleCount: integer('sample_count').notNull(),
  samplesJson: text('samples_json').notNull(),
  captureMethod: text('capture_method', {
    enum: ['browser-geolocation', 'authorized-import', 'map-review']
  }).notNull(),
  pointRole: text('point_role', { enum: ['site-point', 'main-entrance'] }).notNull(),
  capturedAt: integer('captured_at').notNull(),
  evidenceNote: text('evidence_note').notNull(),
  reviewStatus: text('review_status', {
    enum: ['pending', 'approved', 'rejected', 'superseded']
  }).notNull().default('pending'),
  reviewedBy: text('reviewed_by').references(() => adminUsers.id, { onDelete: 'set null' }),
  reviewedAt: integer('reviewed_at'),
  reviewNote: text('review_note'),
  supersededByObservationId: text('superseded_by_observation_id')
    .references((): AnySQLiteColumn => placeCoordinateObservations.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('coordinate_observations_client_id_unique').on(table.clientObservationId),
  index('coordinate_observations_place_status_idx').on(table.placeId, table.reviewStatus),
  index('coordinate_observations_status_created_idx').on(table.reviewStatus, table.createdAt),
  check('coordinate_observations_crs_check', sql`${table.coordinateSystem} in ('WGS84', 'GCJ-02', 'BD-09')`),
  check('coordinate_observations_method_check', sql`${table.captureMethod} in ('browser-geolocation', 'authorized-import', 'map-review')`),
  check('coordinate_observations_role_check', sql`${table.pointRole} in ('site-point', 'main-entrance')`),
  check('coordinate_observations_status_check', sql`${table.reviewStatus} in ('pending', 'approved', 'rejected', 'superseded')`),
  check('coordinate_observations_longitude_check', sql`${table.longitude} between -180 and 180`),
  check('coordinate_observations_latitude_check', sql`${table.latitude} between -90 and 90`),
  check('coordinate_observations_accuracy_check', sql`${table.accuracyMeters} between 0 and 1000`),
  check('coordinate_observations_sample_count_check', sql`${table.sampleCount} between 1 and 10`),
  check('coordinate_observations_review_check', sql`(${table.reviewStatus} = 'pending' and ${table.reviewedAt} is null) or (${table.reviewStatus} != 'pending' and ${table.reviewedAt} is not null)`)
])

export const contents = sqliteTable('contents', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['guide', 'department', 'club', 'notice'] }).notNull(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull().default(''),
  category: text('category'),
  audience: text('audience'),
  metadataJson: text('metadata_json').notNull().default('{}'),
  isFeatured: integer('is_featured', { mode: 'boolean' }).notNull().default(false),
  status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
  lastVerifiedAt: integer('last_verified_at'),
  publishedAt: integer('published_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('contents_kind_slug_unique').on(table.kind, table.slug),
  index('contents_public_list_idx').on(table.status, table.kind, table.isFeatured),
  check('contents_kind_check', sql`${table.kind} in ('guide', 'department', 'club', 'notice')`),
  check('contents_status_check', sql`${table.status} in ('draft', 'published', 'archived')`)
])

export const placeSources = sqliteTable('place_sources', {
  placeId: text('place_id').notNull().references(() => places.id, { onDelete: 'cascade' }),
  sourceId: text('source_id').notNull().references(() => sources.id, { onDelete: 'restrict' }),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  createdAt: timestamp('created_at')
}, table => [
  primaryKey({ columns: [table.placeId, table.sourceId] }),
  index('place_sources_source_idx').on(table.sourceId)
])

export const contentSources = sqliteTable('content_sources', {
  contentId: text('content_id').notNull().references(() => contents.id, { onDelete: 'cascade' }),
  sourceId: text('source_id').notNull().references(() => sources.id, { onDelete: 'restrict' }),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  createdAt: timestamp('created_at')
}, table => [
  primaryKey({ columns: [table.contentId, table.sourceId] }),
  index('content_sources_source_idx').on(table.sourceId)
])

export const organizationAdminScopes = sqliteTable('organization_admin_scopes', {
  adminUserId: text('admin_user_id').primaryKey().references(() => adminUsers.id, { onDelete: 'cascade' }),
  contentId: text('content_id').notNull().references(() => contents.id, { onDelete: 'cascade' }),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('organization_admin_scopes_content_unique').on(table.contentId),
  index('organization_admin_scopes_creator_idx').on(table.createdByAdminId)
])

export const procedures = sqliteTable('procedures', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull().default(''),
  category: text('category'),
  audienceJson: text('audience_json').notNull().default('[]'),
  method: text('method', { enum: ['online', 'offline', 'mixed'] }).notNull(),
  informationState: text('information_state', {
    enum: ['confirmed', 'partial', 'awaiting-notice']
  }).notNull().default('awaiting-notice'),
  statusText: text('status_text').notNull(),
  processingTime: text('processing_time'),
  deadlineText: text('deadline_text'),
  startsAt: integer('starts_at'),
  endsAt: integer('ends_at'),
  validFrom: integer('valid_from'),
  validUntil: integer('valid_until'),
  departmentId: text('department_id').references(() => contents.id, { onDelete: 'set null' }),
  guideId: text('guide_id').references(() => contents.id, { onDelete: 'set null' }),
  seedOwner: text('seed_owner'),
  status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
  lastVerifiedAt: integer('last_verified_at'),
  publishedAt: integer('published_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('procedures_slug_unique').on(table.slug),
  index('procedures_public_list_idx').on(table.status, table.category, table.startsAt),
  index('procedures_department_idx').on(table.departmentId),
  index('procedures_guide_idx').on(table.guideId),
  check('procedures_method_check', sql`${table.method} in ('online', 'offline', 'mixed')`),
  check('procedures_information_state_check', sql`${table.informationState} in ('confirmed', 'partial', 'awaiting-notice')`),
  check('procedures_status_check', sql`${table.status} in ('draft', 'published', 'archived')`),
  check('procedures_audience_json_check', sql`json_valid(${table.audienceJson}) and json_array_length(${table.audienceJson}) >= 1`),
  check('procedures_schedule_check', sql`${table.startsAt} is null or ${table.endsAt} is null or ${table.endsAt} >= ${table.startsAt}`),
  check('procedures_validity_check', sql`${table.validFrom} is null or ${table.validUntil} is null or ${table.validUntil} >= ${table.validFrom}`)
])

export const procedureSteps = sqliteTable('procedure_steps', {
  id: text('id').primaryKey(),
  procedureId: text('procedure_id').notNull().references(() => procedures.id, { onDelete: 'cascade' }),
  stepOrder: integer('step_order').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  audienceJson: text('audience_json').notNull().default('[]'),
  informationState: text('information_state', {
    enum: ['confirmed', 'partial', 'awaiting-notice']
  }).notNull().default('awaiting-notice'),
  timeText: text('time_text'),
  placeId: text('place_id').references(() => places.id, { onDelete: 'set null' }),
  departmentId: text('department_id').references(() => contents.id, { onDelete: 'set null' }),
  actionUrl: text('action_url'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('procedure_steps_order_unique').on(table.procedureId, table.stepOrder),
  index('procedure_steps_place_idx').on(table.placeId),
  index('procedure_steps_department_idx').on(table.departmentId),
  check('procedure_steps_order_check', sql`${table.stepOrder} >= 1`),
  check('procedure_steps_audience_json_check', sql`json_valid(${table.audienceJson}) and json_array_length(${table.audienceJson}) >= 1`),
  check('procedure_steps_information_state_check', sql`${table.informationState} in ('confirmed', 'partial', 'awaiting-notice')`)
])

export const procedureMaterials = sqliteTable('procedure_materials', {
  id: text('id').primaryKey(),
  procedureId: text('procedure_id').notNull().references(() => procedures.id, { onDelete: 'cascade' }),
  itemOrder: integer('item_order').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  audienceJson: text('audience_json').notNull().default('[]'),
  isRequired: integer('is_required', { mode: 'boolean' }),
  informationState: text('information_state', {
    enum: ['confirmed', 'partial', 'awaiting-notice']
  }).notNull().default('awaiting-notice'),
  placeId: text('place_id').references(() => places.id, { onDelete: 'set null' }),
  departmentId: text('department_id').references(() => contents.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('procedure_materials_order_unique').on(table.procedureId, table.itemOrder),
  index('procedure_materials_place_idx').on(table.placeId),
  index('procedure_materials_department_idx').on(table.departmentId),
  check('procedure_materials_order_check', sql`${table.itemOrder} >= 1`),
  check('procedure_materials_audience_json_check', sql`json_valid(${table.audienceJson}) and json_array_length(${table.audienceJson}) >= 1`),
  check('procedure_materials_information_state_check', sql`${table.informationState} in ('confirmed', 'partial', 'awaiting-notice')`)
])

export const procedurePlaces = sqliteTable('procedure_places', {
  procedureId: text('procedure_id').notNull().references(() => procedures.id, { onDelete: 'cascade' }),
  placeId: text('place_id').notNull().references(() => places.id, { onDelete: 'restrict' }),
  role: text('role').notNull().default('related'),
  sortOrder: integer('sort_order').notNull(),
  createdAt: timestamp('created_at')
}, table => [
  primaryKey({ columns: [table.procedureId, table.placeId] }),
  uniqueIndex('procedure_places_order_unique').on(table.procedureId, table.sortOrder),
  index('procedure_places_place_idx').on(table.placeId),
  check('procedure_places_order_check', sql`${table.sortOrder} >= 1`)
])

export const procedureSources = sqliteTable('procedure_sources', {
  procedureId: text('procedure_id').notNull().references(() => procedures.id, { onDelete: 'cascade' }),
  sourceId: text('source_id').notNull().references(() => sources.id, { onDelete: 'restrict' }),
  claimScope: text('claim_scope').notNull().default(''),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull(),
  createdAt: timestamp('created_at')
}, table => [
  primaryKey({ columns: [table.procedureId, table.sourceId] }),
  uniqueIndex('procedure_sources_order_unique').on(table.procedureId, table.sortOrder),
  index('procedure_sources_source_idx').on(table.sourceId),
  check('procedure_sources_order_check', sql`${table.sortOrder} >= 1`)
])

export const feedback = sqliteTable('feedback', {
  id: text('id').primaryKey(),
  targetType: text('target_type', { enum: ['general', 'place', 'content', 'procedure', 'claim'] }).notNull(),
  targetId: text('target_id'),
  reasonType: text('reason_type').notNull(),
  message: text('message').notNull(),
  /** 用户认为正确的说法（纠错回执用，选填）。 */
  expected: text('expected'),
  evidenceUrl: text('evidence_url'),
  pageUrl: text('page_url'),
  contact: text('contact'),
  /** 可查询回执号；历史数据为 null。 */
  receiptCode: text('receipt_code'),
  status: text('status', { enum: ['new', 'reviewing', 'resolved', 'rejected', 'spam'] }).notNull().default('new'),
  resolutionNote: text('resolution_note'),
  submitterIpHash: text('submitter_ip_hash'),
  resolvedBy: text('resolved_by').references(() => adminUsers.id, { onDelete: 'set null' }),
  resolvedAt: integer('resolved_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('feedback_status_created_idx').on(table.status, table.createdAt),
  index('feedback_target_idx').on(table.targetType, table.targetId),
  uniqueIndex('feedback_receipt_code_unique').on(table.receiptCode),
  check('feedback_status_check', sql`${table.status} in ('new', 'reviewing', 'resolved', 'rejected', 'spam')`),
  check('feedback_target_type_check', sql`${table.targetType} in ('general', 'place', 'content', 'procedure', 'claim')`),
  check('feedback_target_id_check', sql`(${table.targetType} = 'general' and ${table.targetId} is null) or (${table.targetType} != 'general' and ${table.targetId} is not null)`)
])

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  actorAdminId: text('actor_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  requestId: text('request_id'),
  detailsJson: text('details_json').notNull().default('{}'),
  createdAt: timestamp('created_at')
}, table => [
  index('audit_logs_entity_idx').on(table.entityType, table.entityId),
  index('audit_logs_created_idx').on(table.createdAt)
])

export const frontendFeatureSettings = sqliteTable('frontend_feature_settings', {
  key: text('key').primaryKey(),
  isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
  placement: text('placement', { enum: ['default', 'quick', 'timeline', 'services'] })
    .notNull()
    .default('default'),
  sortOrder: integer('sort_order').notNull().default(100),
  updatedByAdminId: text('updated_by_admin_id')
    .references(() => adminUsers.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at')
}, table => [
  index('frontend_feature_settings_enabled_idx').on(table.isEnabled)
])

export const rateLimitBuckets = sqliteTable('rate_limit_buckets', {
  bucketKey: text('bucket_key').primaryKey(),
  hitCount: integer('hit_count').notNull(),
  resetAt: integer('reset_at').notNull()
}, table => [
  index('rate_limit_buckets_reset_idx').on(table.resetAt)
])

export const visitors = sqliteTable('visitors', {
  id: text('id').primaryKey(),
  firstSeenAt: integer('first_seen_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  lastIp: text('last_ip'),
  lastCountry: text('last_country'),
  lastRegion: text('last_region'),
  lastCity: text('last_city'),
  lastUserAgent: text('last_user_agent'),
  lastPath: text('last_path'),
  eventCount: integer('event_count').notNull().default(0),
  userId: text('user_id'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('visitors_last_seen_idx').on(table.lastSeenAt),
  index('visitors_last_ip_idx').on(table.lastIp),
  index('visitors_user_idx').on(table.userId)
])

export const visitorEvents = sqliteTable('visitor_events', {
  id: text('id').primaryKey(),
  visitorId: text('visitor_id').notNull().references(() => visitors.id, { onDelete: 'cascade' }),
  userId: text('user_id'),
  ip: text('ip'),
  country: text('country'),
  region: text('region'),
  city: text('city'),
  userAgent: text('user_agent'),
  path: text('path'),
  method: text('method'),
  action: text('action').notNull(),
  metaJson: text('meta_json').notNull().default('{}'),
  createdAt: timestamp('created_at')
}, table => [
  index('visitor_events_visitor_created_idx').on(table.visitorId, table.createdAt),
  index('visitor_events_action_created_idx').on(table.action, table.createdAt),
  index('visitor_events_ip_created_idx').on(table.ip, table.createdAt),
  index('visitor_events_created_idx').on(table.createdAt),
  // 公告确认人数按 meta_json 里的 noticeId 分组并 count(distinct visitor_id)，
  // 是 visitor_events 上唯一的热聚合（迁移 0052_visitor_event_json_indexes）。
  // action 必须在首列：部分索引或表达式首列的写法，规划器拿不到前导等值约束，
  // 会退回 action_created_idx 再建临时表，24 万事件下 31ms 变回 1230ms。
  index('visitor_events_notice_confirm_idx')
    .on(table.action, sql`json_extract(${table.metaJson}, '$.noticeId')`, table.visitorId)
])

export const visitorBans = sqliteTable('visitor_bans', {
  id: text('id').primaryKey(),
  scope: text('scope', { enum: ['ip', 'visitor', 'user'] }).notNull(),
  value: text('value').notNull(),
  reason: text('reason').notNull().default(''),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  bannedByAdminId: text('banned_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  expiresAt: integer('expires_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('visitor_bans_scope_value_idx').on(table.scope, table.value),
  index('visitor_bans_active_idx').on(table.isActive),
  check('visitor_bans_scope_check', sql`${table.scope} in ('ip', 'visitor', 'user')`)
])

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  major: text('major'),
  dormBuilding: text('dorm_building'),
  chatDormBuilding: text('chat_dorm_building'),
  // 开放注册（邮箱验证码）：email 注册时验证后写入；管理员建号的历史账号可为 NULL。
  email: text('email'),
  emailVerifiedAt: integer('email_verified_at'),
  status: text('status', { enum: ['active', 'disabled', 'banned'] }).notNull().default('active'),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  lastLoginAt: integer('last_login_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('users_username_unique').on(table.username),
  uniqueIndex('users_email_unique').on(table.email),
  index('users_status_idx').on(table.status),
  index('users_dorm_idx').on(table.dormBuilding),
  index('users_chat_dorm_idx').on(table.chatDormBuilding),
  index('users_major_idx').on(table.major),
  check('users_status_check', sql`${table.status} in ('active', 'disabled', 'banned')`)
])

export const treasureStamps = sqliteTable('treasure_stamps', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  pointId: text('point_id').notNull(),
  collectedAt: integer('collected_at').notNull()
}, table => [
  primaryKey({ columns: [table.userId, table.pointId] })
])

export const userSessions = sqliteTable('user_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  csrfTokenHash: text('csrf_token_hash').notNull(),
  expiresAt: integer('expires_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('user_sessions_token_hash_unique').on(table.tokenHash),
  index('user_sessions_user_idx').on(table.userId),
  index('user_sessions_expires_idx').on(table.expiresAt)
])

export const chatRooms = sqliteTable('chat_rooms', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['public', 'dorm', 'place'] }).notNull(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  dormBuilding: text('dorm_building'),
  // kind='place' 的楼栋群：对应地图点位（places.category IN ('campus-building','dorm')）
  placeId: text('place_id'),
  isMutedAll: integer('is_muted_all', { mode: 'boolean' }).notNull().default(false),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('chat_rooms_slug_unique').on(table.slug),
  index('chat_rooms_kind_idx').on(table.kind),
  index('chat_rooms_dorm_idx').on(table.dormBuilding),
  // 一个点位一个群；非 place 房为 NULL 不受约束
  uniqueIndex('chat_rooms_place_unique').on(table.placeId).where(sql`${table.kind} = 'place'`),
  check('chat_rooms_kind_check', sql`${table.kind} in ('public', 'dorm', 'place')`)
])

/**
 * 注册邮箱验证码（hash 存储，10 分钟有效、5 次尝试后作废）。
 * 单实例部署 + 低频写入，主键直接用 email（一邮箱同时只有一个有效码）。
 */
export const emailVerifications = sqliteTable('email_verifications', {
  email: text('email').primaryKey(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: integer('expires_at').notNull(),
  createdAt: timestamp('created_at')
})

export const chatMembers = sqliteTable('chat_members', {
  roomId: text('room_id').notNull().references(() => chatRooms.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  joinedAt: integer('joined_at').notNull(),
  lastReadAt: integer('last_read_at')
}, table => [
  primaryKey({ columns: [table.roomId, table.userId] }),
  index('chat_members_user_idx').on(table.userId)
])

export const chatMessages = sqliteTable('chat_messages', {
  id: text('id').primaryKey(),
  roomId: text('room_id').notNull().references(() => chatRooms.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  displayName: text('display_name').notNull(),
  body: text('body').notNull(),
  deletedAt: integer('deleted_at'),
  createdAt: timestamp('created_at')
}, table => [
  index('chat_messages_room_created_idx').on(table.roomId, table.createdAt),
  index('chat_messages_user_created_idx').on(table.userId, table.createdAt)
])

export const chatMutes = sqliteTable('chat_mutes', {
  id: text('id').primaryKey(),
  roomId: text('room_id').references(() => chatRooms.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull().default(''),
  mutedByAdminId: text('muted_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  expiresAt: integer('expires_at'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('chat_mutes_user_active_idx').on(table.userId, table.isActive),
  index('chat_mutes_room_user_idx').on(table.roomId, table.userId)
])

export const assistantWebKnowledge = sqliteTable('assistant_web_knowledge', {
  id: text('id').primaryKey(),
  queryHash: text('query_hash').notNull(),
  query: text('query').notNull(),
  title: text('title').notNull(),
  url: text('url').notNull(),
  snippet: text('snippet').notNull(),
  sourceHost: text('source_host').notNull(),
  status: text('status', { enum: ['active', 'expired', 'rejected'] }).notNull().default('active'),
  fetchedAt: integer('fetched_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  lastUsedAt: integer('last_used_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('assistant_web_knowledge_query_url_unique').on(table.queryHash, table.url),
  index('assistant_web_knowledge_query_expiry_idx').on(table.queryHash, table.status, table.expiresAt),
  index('assistant_web_knowledge_host_idx').on(table.sourceHost),
  check('assistant_web_knowledge_status_check', sql`${table.status} in ('active', 'expired', 'rejected')`)
])

export const assistantAnswerCache = sqliteTable('assistant_answer_cache', {
  id: text('id').primaryKey(),
  cacheKey: text('cache_key').notNull(),
  query: text('query').notNull(),
  responseJson: text('response_json').notNull(),
  knowledgeRevision: integer('knowledge_revision').notNull().default(0),
  expiresAt: integer('expires_at').notNull(),
  lastUsedAt: integer('last_used_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('assistant_answer_cache_key_unique').on(table.cacheKey),
  index('assistant_answer_cache_expiry_idx').on(table.expiresAt),
  index('assistant_answer_cache_query_idx').on(table.query)
])

// 知识修订号的持久化单行表（id 固定为 'assistant'）。原来是进程内计数，重启归零，
// 会让上一轮留在 assistant_answer_cache 里的旧答案继续命中。
export const assistantKnowledgeState = sqliteTable('assistant_knowledge_state', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull().default(0),
  updatedAt: integer('updated_at').notNull().default(0)
})

export const assistantKnowledgeEntries = sqliteTable('assistant_knowledge_entries', {
  id: text('id').primaryKey(),
  kind: text('kind', {
    enum: ['official_reference', 'campus_template', 'student_experience']
  }).notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  keywordsJson: text('keywords_json').notNull().default('[]'),
  publicUrl: text('public_url'),
  confidence: integer('confidence').notNull().default(50),
  sourceNote: text('source_note').notNull().default(''),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  importedAt: integer('imported_at').notNull(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('assistant_knowledge_kind_active_idx').on(table.kind, table.isActive),
  index('assistant_knowledge_category_active_idx').on(table.category, table.isActive),
  check('assistant_knowledge_kind_check', sql`${table.kind} in ('official_reference', 'campus_template', 'student_experience')`),
  check('assistant_knowledge_confidence_check', sql`${table.confidence} between 0 and 100`)
])

export const knowledgeDocuments = sqliteTable('knowledge_documents', {
  id: text('id').primaryKey(),
  sourceId: text('source_id').references(() => sources.id, { onDelete: 'set null' }),
  kind: text('kind', {
    enum: ['webpage', 'pdf', 'document', 'spreadsheet', 'chat_export', 'manual', 'api']
  }).notNull(),
  title: text('title').notNull(),
  originalUrl: text('original_url'),
  storagePath: text('storage_path'),
  mimeType: text('mime_type'),
  contentHash: text('content_hash').notNull(),
  extractedText: text('extracted_text').notNull().default(''),
  metadataJson: text('metadata_json').notNull().default('{}'),
  status: text('status', {
    enum: ['imported', 'processing', 'ready', 'failed', 'archived']
  }).notNull().default('imported'),
  capturedAt: integer('captured_at').notNull(),
  processedAt: integer('processed_at'),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('knowledge_documents_origin_hash_unique').on(table.originalUrl, table.contentHash),
  index('knowledge_documents_hash_idx').on(table.contentHash),
  index('knowledge_documents_status_captured_idx').on(table.status, table.capturedAt),
  index('knowledge_documents_source_idx').on(table.sourceId),
  check('knowledge_documents_kind_check', sql`${table.kind} in ('webpage', 'pdf', 'document', 'spreadsheet', 'chat_export', 'manual', 'api')`),
  check('knowledge_documents_status_check', sql`${table.status} in ('imported', 'processing', 'ready', 'failed', 'archived')`)
])

export const knowledgeCrawlQueue = sqliteTable('knowledge_crawl_queue', {
  url: text('url').primaryKey(),
  hostname: text('hostname').notNull(),
  label: text('label').notNull().default(''),
  depth: integer('depth').notNull().default(0),
  discoveredFrom: text('discovered_from'),
  priority: integer('priority').notNull().default(0),
  status: text('status', { enum: ['pending', 'processing', 'completed', 'failed'] }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  lastAttemptAt: integer('last_attempt_at'),
  nextAttemptAt: integer('next_attempt_at'),
  lastError: text('last_error').notNull().default(''),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('knowledge_crawl_queue_status_priority_idx').on(table.status, table.priority, table.createdAt),
  index('knowledge_crawl_queue_retry_idx').on(table.status, table.nextAttemptAt),
  index('knowledge_crawl_queue_host_idx').on(table.hostname, table.status),
  check('knowledge_crawl_queue_status_check', sql`${table.status} in ('pending', 'processing', 'completed', 'failed')`),
  check('knowledge_crawl_queue_depth_check', sql`${table.depth} >= 0`),
  check('knowledge_crawl_queue_attempts_check', sql`${table.attempts} >= 0`)
])

export const knowledgeEntities = sqliteTable('knowledge_entities', {
  id: text('id').primaryKey(),
  entityType: text('entity_type', {
    enum: ['person', 'major', 'college', 'place', 'policy', 'procedure', 'organization', 'term', 'other']
  }).notNull(),
  canonicalName: text('canonical_name').notNull(),
  normalizedName: text('normalized_name').notNull(),
  aliasesJson: text('aliases_json').notNull().default('[]'),
  summary: text('summary').notNull().default(''),
  status: text('status', { enum: ['active', 'merged', 'archived'] }).notNull().default('active'),
  mergedIntoId: text('merged_into_id').references((): AnySQLiteColumn => knowledgeEntities.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('knowledge_entities_type_name_unique').on(table.entityType, table.normalizedName),
  index('knowledge_entities_status_type_idx').on(table.status, table.entityType),
  check('knowledge_entities_type_check', sql`${table.entityType} in ('person', 'major', 'college', 'place', 'policy', 'procedure', 'organization', 'term', 'other')`),
  check('knowledge_entities_status_check', sql`${table.status} in ('active', 'merged', 'archived')`)
])

export const knowledgeClaims = sqliteTable('knowledge_claims', {
  id: text('id').primaryKey(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  statement: text('statement').notNull(),
  keywordsJson: text('keywords_json').notNull().default('[]'),
  searchText: text('search_text').notNull().default(''),
  confidenceLabel: text('confidence_label', {
    enum: ['extracted', 'inferred', 'ambiguous', 'unverified']
  }).notNull().default('unverified'),
  confidenceScore: integer('confidence_score').notNull().default(50),
  reviewStatus: text('review_status', {
    enum: ['draft', 'review', 'published', 'rejected', 'archived']
  }).notNull().default('draft'),
  publicUrl: text('public_url'),
  sourceNote: text('source_note').notNull().default(''),
  validFrom: integer('valid_from'),
  validUntil: integer('valid_until'),
  // 证据条数计数器：后台概览的 health 聚合要统计「评审/已发布但没有证据」的条数。
  // 用 NOT EXISTS 相关子查询跑在 12 万行上要 1.4–5.9 秒（冷），维护一个计数器后
  // 聚合成单次覆盖索引扫描（约 50ms）。写入路径只有 replaceClaimSources 一处。
  sourceCount: integer('source_count').notNull().default(0),
  publishedAt: integer('published_at'),
  reviewedAt: integer('reviewed_at'),
  reviewedByAdminId: text('reviewed_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  supersedesClaimId: text('supersedes_claim_id').references((): AnySQLiteColumn => knowledgeClaims.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('knowledge_claims_review_category_idx').on(table.reviewStatus, table.category),
  index('knowledge_claims_validity_idx').on(table.reviewStatus, table.validFrom, table.validUntil),
  index('knowledge_claims_updated_idx').on(table.updatedAt),
  // health 聚合的覆盖索引：列全在索引里，扫描量从 180MB 表降到约 2.5MB。
  index('knowledge_claims_health_idx').on(table.reviewStatus, table.confidenceLabel, table.validUntil, table.sourceCount),
  // 「按分类统计」原来靠 group by 全表扫，覆盖索引把它从 375ms 降到 10ms。
  index('knowledge_claims_category_idx').on(table.category),
  check('knowledge_claims_confidence_label_check', sql`${table.confidenceLabel} in ('extracted', 'inferred', 'ambiguous', 'unverified')`),
  check('knowledge_claims_confidence_score_check', sql`${table.confidenceScore} between 0 and 100`),
  check('knowledge_claims_review_status_check', sql`${table.reviewStatus} in ('draft', 'review', 'published', 'rejected', 'archived')`),
  check('knowledge_claims_valid_range_check', sql`${table.validUntil} is null or ${table.validFrom} is null or ${table.validUntil} >= ${table.validFrom}`),
  check('knowledge_claims_published_at_check', sql`${table.reviewStatus} <> 'published' or ${table.publishedAt} is not null`)
])

export const knowledgeClaimSources = sqliteTable('knowledge_claim_sources', {
  id: text('id').primaryKey(),
  claimId: text('claim_id').notNull().references(() => knowledgeClaims.id, { onDelete: 'cascade' }),
  sourceId: text('source_id').references(() => sources.id, { onDelete: 'set null' }),
  documentId: text('document_id').references(() => knowledgeDocuments.id, { onDelete: 'set null' }),
  evidenceQuote: text('evidence_quote').notNull().default(''),
  locator: text('locator').notNull().default(''),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  createdAt: timestamp('created_at')
}, table => [
  index('knowledge_claim_sources_claim_idx').on(table.claimId, table.isPrimary),
  index('knowledge_claim_sources_source_idx').on(table.sourceId),
  index('knowledge_claim_sources_document_idx').on(table.documentId),
  check('knowledge_claim_sources_reference_check', sql`${table.sourceId} is not null or ${table.documentId} is not null`)
])

export const knowledgeClaimEntities = sqliteTable('knowledge_claim_entities', {
  claimId: text('claim_id').notNull().references(() => knowledgeClaims.id, { onDelete: 'cascade' }),
  entityId: text('entity_id').notNull().references(() => knowledgeEntities.id, { onDelete: 'cascade' }),
  role: text('role', { enum: ['subject', 'object', 'mentioned'] }).notNull().default('mentioned'),
  createdAt: timestamp('created_at')
}, table => [
  primaryKey({ columns: [table.claimId, table.entityId, table.role] }),
  index('knowledge_claim_entities_entity_idx').on(table.entityId, table.role),
  check('knowledge_claim_entities_role_check', sql`${table.role} in ('subject', 'object', 'mentioned')`)
])

export const knowledgeConflicts = sqliteTable('knowledge_conflicts', {
  id: text('id').primaryKey(),
  leftClaimId: text('left_claim_id').notNull().references(() => knowledgeClaims.id, { onDelete: 'cascade' }),
  rightClaimId: text('right_claim_id').notNull().references(() => knowledgeClaims.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  status: text('status', { enum: ['open', 'resolved', 'dismissed'] }).notNull().default('open'),
  resolutionNote: text('resolution_note').notNull().default(''),
  resolvedAt: integer('resolved_at'),
  resolvedByAdminId: text('resolved_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('knowledge_conflicts_pair_unique').on(table.leftClaimId, table.rightClaimId),
  index('knowledge_conflicts_status_idx').on(table.status, table.createdAt),
  check('knowledge_conflicts_status_check', sql`${table.status} in ('open', 'resolved', 'dismissed')`),
  check('knowledge_conflicts_distinct_claims_check', sql`${table.leftClaimId} <> ${table.rightClaimId}`)
])

export const assistantRuns = sqliteTable('assistant_runs', {
  id: text('id').primaryKey(),
  requestId: text('request_id').notNull(),
  queryHash: text('query_hash').notNull(),
  query: text('query').notNull(),
  mode: text('mode', { enum: ['local', 'ai', 'error'] }).notNull(),
  /** 调用来源：网站 / 小程序 / QQ 机器人 / 微信机器人。 */
  channel: text('channel', { enum: ['web', 'miniapp', 'qq', 'wechat'] }).notNull().default('web'),
  retrievalPath: text('retrieval_path', {
    enum: ['feature_api', 'local_database', 'answer_cache', 'web_cache', 'web_search', 'error']
  }).notNull(),
  usedWebSearch: integer('used_web_search', { mode: 'boolean' }).notNull().default(false),
  cacheHit: integer('cache_hit', { mode: 'boolean' }).notNull().default(false),
  success: integer('success', { mode: 'boolean' }).notNull().default(true),
  errorCode: text('error_code'),
  analysisMs: integer('analysis_ms').notNull().default(0),
  featureApiMs: integer('feature_api_ms').notNull().default(0),
  databaseMs: integer('database_ms').notNull().default(0),
  webCacheMs: integer('web_cache_ms').notNull().default(0),
  webSearchMs: integer('web_search_ms').notNull().default(0),
  answerMs: integer('answer_ms').notNull().default(0),
  totalMs: integer('total_ms').notNull().default(0),
  firstTokenMs: integer('first_token_ms').notNull().default(0),
  citationCount: integer('citation_count').notNull().default(0),
  ipAddress: text('ip_address'),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('assistant_runs_request_unique').on(table.requestId),
  index('assistant_runs_created_idx').on(table.createdAt),
  index('assistant_runs_path_created_idx').on(table.retrievalPath, table.createdAt),
  index('assistant_runs_success_created_idx').on(table.success, table.createdAt),
  index('assistant_runs_channel_created_idx').on(table.channel, table.createdAt),
  check('assistant_runs_mode_check', sql`${table.mode} in ('local', 'ai', 'error')`),
  check('assistant_runs_path_check', sql`${table.retrievalPath} in ('feature_api', 'local_database', 'answer_cache', 'web_cache', 'web_search', 'error')`)
])

export const assistantSessionMemory = sqliteTable('assistant_session_memory', {
  id: text('id').primaryKey(),
  sessionKey: text('session_key').notNull(),
  kind: text('kind', {
    enum: ['preference', 'fact', 'answered', 'open_question']
  }).notNull(),
  content: text('content').notNull(),
  contentHash: text('content_hash'),
  sourceQueryHash: text('source_query_hash').notNull(),
  sourceQuery: text('source_query').notNull(),
  answerDigest: text('answer_digest'),
  importance: integer('importance').notNull().default(50),
  hitCount: integer('hit_count').notNull().default(0),
  lastHitAt: integer('last_hit_at'),
  expiresAt: integer('expires_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('assistant_session_memory_session_kind_idx').on(table.sessionKey, table.kind),
  index('assistant_session_memory_session_hit_idx').on(table.sessionKey, table.lastHitAt),
  index('assistant_session_memory_content_dedupe_idx').on(table.sessionKey, table.kind, table.contentHash),
  index('assistant_session_memory_expiry_idx').on(table.expiresAt),
  check('assistant_session_memory_kind_check', sql`${table.kind} in ('preference', 'fact', 'answered', 'open_question')`),
  check('assistant_session_memory_importance_check', sql`${table.importance} between 0 and 100`)
])

/**
 * User-generated place reviews. Keyed by the *public map place id* (for example
 * `amap-import-row-030` or a DB place uuid), because the map catalog merges
 * preview fixtures, AMap owner-map imports and DB places — most of which are
 * not rows in the `places` table. One review per user per place.
 */
export const placeReviews = sqliteTable('place_reviews', {
  id: text('id').primaryKey(),
  placeId: text('place_id').notNull(),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  anonymousKey: text('anonymous_key'),
  // 提交时返回给提交者的进度查询码（8 位易读字符）。匿名 key 只在同一进程内
  // 稳定，服务重启后"我的评价"就认不出来了；查询码是跨会话查审核进度的凭据。
  // 历史评价为 NULL，只有新提交的评价生成。
  trackCode: text('track_code'),
  score: integer('score').notNull(),
  content: text('content').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'rejected'] }).notNull().default('pending'),
  reviewedByAdminId: text('reviewed_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  reviewedAt: integer('reviewed_at'),
  reviewNote: text('review_note'),
  // Seed reviews (rewritten third-party user reviews imported as initial
  // content) are marked source='seed' and excluded from the public aggregate
  // score so they cannot skew the student-submitted average.
  //
  // 三种取值语义不同，不是同一含义的改名：
  //   user     = 学生自己提交的评价（唯一参与公开评分聚合的一类）
  //   seed     = 后台整理的展示卡，前台列表展示但不计入聚合
  //   original = 抓取来的原文评论，仅后台可见（前台列表按 source IN ('seed','user') 过滤）
  source: text('source', { enum: ['user', 'seed', 'original'] }).notNull().default('user'),
  sourceUrl: text('source_url'),
  sourcePlatform: text('source_platform', { enum: ['dianping', 'meituan'] }),
  collectedAt: integer('collected_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('place_reviews_user_place_unique').on(table.userId, table.placeId),
  uniqueIndex('place_reviews_anon_place_unique').on(table.anonymousKey, table.placeId),
  uniqueIndex('place_reviews_track_code_unique').on(table.trackCode),
  index('place_reviews_place_status_idx').on(table.placeId, table.status),
  index('place_reviews_status_created_idx').on(table.status, table.createdAt),
  check('place_reviews_score_check', sql`${table.score} between 1 and 5`),
  check('place_reviews_status_check', sql`${table.status} in ('pending', 'approved', 'rejected')`)
])

/**
 * Cached AMap POI rating seed data per public map place id. Fetched by the
 * `db:seed:amap-ratings` script and served to the map popup with the source
 * clearly labelled (never copies third-party review text — the project policy
 * only allows referencing the platform's aggregate score).
 */
export const placeAmapRatings = sqliteTable('place_amap_ratings', {
  placeId: text('place_id').primaryKey(),
  amapPoiId: text('amap_poi_id').notNull(),
  amapPoiName: text('amap_poi_name').notNull(),
  score: real('score'),
  cost: real('cost'),
  fetchedAt: integer('fetched_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('place_amap_ratings_expiry_idx').on(table.expiresAt),
  check('place_amap_ratings_score_check', sql`${table.score} is null or ${table.score} between 0 and 5`),
  check('place_amap_ratings_cost_check', sql`${table.cost} is null or ${table.cost} >= 0`)
])

/**
 * Merchant promotion settings (backoffice): per-place Meituan jump link,
 * promo weight for ranking boosts and AI recommendation frequency.
 * 2026-11-10 推广位下线，表保留只读，不再写入，也不再有任何读写入口。
 */
export const placeMerchants = sqliteTable('place_merchants', {
  placeId: text('place_id').primaryKey(),
  meituanUrl: text('meituan_url'),
  /** QR code image (mini-program/merchant QR) uploaded by the backoffice; shown on the map popup and zoomable for scanning. */
  qrCodeUrl: text('qr_code_url'),
  promoWeight: integer('promo_weight').notNull().default(0),
  aiFrequency: integer('ai_frequency').notNull().default(0),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  updatedAt: timestamp('updated_at')
}, table => [
  index('place_merchants_enabled_idx').on(table.enabled),
  check('place_merchants_promo_weight_check', sql`${table.promoWeight} between 0 and 100`),
  check('place_merchants_ai_frequency_check', sql`${table.aiFrequency} between 0 and 100`)
])

export const assistantEmbeddings = sqliteTable('assistant_embeddings', {
  id: text('id').primaryKey(),
  sourceType: text('source_type', {
    enum: ['entry', 'claim', 'document', 'place', 'content', 'procedure', 'memory']
  }).notNull(),
  sourceId: text('source_id').notNull(),
  chunkIndex: integer('chunk_index').notNull().default(0),
  content: text('content').notNull(),
  textHash: text('text_hash').notNull(),
  embedding: blob('embedding', { mode: 'buffer' }).notNull(),
  model: text('model').notNull(),
  dimension: integer('dimension').notNull(),
  title: text('title').notNull().default(''),
  url: text('url').notNull().default(''),
  snippet: text('snippet').notNull().default(''),
  source: text('source').notNull().default('site'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('assistant_embeddings_source_unique').on(table.sourceType, table.sourceId, table.chunkIndex),
  index('assistant_embeddings_source_idx').on(table.sourceType, table.sourceId),
  index('assistant_embeddings_updated_idx').on(table.updatedAt),
  check('assistant_embeddings_source_type_check', sql`${table.sourceType} in ('entry', 'claim', 'document', 'place', 'content', 'procedure', 'memory')`),
  check('assistant_embeddings_dimension_check', sql`${table.dimension} between 1 and 4096`)
])

/**
 * Likes on place reviews. One row per (review, user); the composite primary
 * key is the dedupe — a repeated like by the same user is a no-op.
 */
export const reviewLikes = sqliteTable('review_likes', {
  reviewId: text('review_id').notNull().references(() => placeReviews.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at')
}, table => [
  primaryKey({ columns: [table.reviewId, table.userId] }),
  index('review_likes_user_idx').on(table.userId),
  index('review_likes_review_idx').on(table.reviewId)
])

export const recruitForms = sqliteTable('recruit_forms', {
  id: text('id').primaryKey(),
  contentId: text('content_id').notNull().references(() => contents.id, { onDelete: 'cascade' }),
  title: text('title').notNull().default('入会申请表'),
  slogan: text('slogan').notNull().default(''),
  intro: text('intro').notNull().default(''),
  status: text('status', { enum: ['open', 'closed'] }).notNull().default('closed'),
  fieldsJson: text('fields_json').notNull().default('[]'),
  docConfigJson: text('doc_config_json').notNull().default('{}'),
  exportColumnsJson: text('export_columns_json').notNull().default('[]'),
  templateDocx: text('template_docx'),
  templateName: text('template_name'),
  views: integer('views').notNull().default(0),
  paymentEnabled: integer('payment_enabled', { mode: 'boolean' }).notNull().default(false),
  paymentWechatImage: text('payment_wechat_image'),
  paymentAlipayImage: text('payment_alipay_image'),
  paymentNote: text('payment_note'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('recruit_forms_content_unique').on(table.contentId)
])

/**
 * 纳新提交表。
 *
 * 按 `created_at` 单条件查询（看板接口取最近 N 天）走全表扫：现有的
 * `(form_id, created_at)` 复合索引前缀是 form_id，单条件用不上。
 * 2026-11-20 实测线上 171 行，全表扫 0.1ms 量级，补单列索引是纯负担，
 * 已否决（曾加过 0078，已 revert）。表涨到五万行以上再评估。
 *
 * 另注意：0075–0077 的 `when` 被写成 1795400000000 / 1795404000000 /
 * 1795480000000，最后一个是 2026-11-24，晚于当前时间。新增迁移的 `when`
 * 必须大于 1795480000000，否则 `scripts/release-tools.mjs:213` 的
 * `entry.when > applied.at(-1).created_at` 判定会把它永久跳过。
 */
export const recruitSubmissions = sqliteTable('recruit_submissions', {
  id: text('id').primaryKey(),
  formId: text('form_id').notNull().references(() => recruitForms.id, { onDelete: 'cascade' }),
  dataJson: text('data_json').notNull().default('{}'),
  name: text('name').notNull().default(''),
  gender: text('gender'),
  studentNo: text('student_no'),
  major: text('major'),
  className: text('class_name'),
  phone: text('phone'),
  qq: text('qq'),
  departments: text('departments'),
  isLeagueMember: text('is_league_member'),
  referrerName: text('referrer_name'),
  paymentConfirmed: integer('payment_confirmed', { mode: 'boolean' }),
  submitIpHash: text('submit_ip_hash'),
  createdAt: timestamp('created_at')
}, table => [
  index('recruit_submissions_form_created_idx').on(table.formId, table.createdAt),
  index('recruit_submissions_created_idx').on(table.createdAt),
  index('recruit_submissions_class_idx').on(table.className)
])

export const recruitDrafts = sqliteTable('recruit_drafts', {
  id: text('id').primaryKey(),
  formId: text('form_id').notNull().references(() => recruitForms.id, { onDelete: 'cascade' }),
  draftKey: text('draft_key').notNull(),
  dataJson: text('data_json').notNull().default('{}'),
  submitted: integer('submitted', { mode: 'boolean' }).notNull().default(false),
  submissionId: text('submission_id'),
  updatedAt: timestamp('created_at')
}, table => [
  uniqueIndex('recruit_drafts_form_key_unique').on(table.formId, table.draftKey)
])

export const recruitReferrers = sqliteTable('recruit_referrers', {
  id: text('id').primaryKey(),
  formId: text('form_id').notNull().references(() => recruitForms.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  code: text('code').notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  views: integer('views').notNull().default(0),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('recruit_referrers_code_unique').on(table.code),
  index('recruit_referrers_form_idx').on(table.formId)
])

export const competitionEvents = sqliteTable('competition_events', {
  id: text('id').primaryKey(),
  contentId: text('content_id').notNull().references(() => contents.id, { onDelete: 'cascade' }),
  title: text('title').notNull().default('新声歌手大赛'),
  /** 现场扫码登记入口开关；关闭后公开登记页只读。 */
  registrationOpen: integer('registration_open', { mode: 'boolean' }).notNull().default(true),
  /** 第几届，例如「2026 年 · 第 1 届」；换届时改这里。 */
  edition: text('edition').notNull().default(''),
  /** 赛程：每轮的日期/时间/地点，JSON 数组。 */
  scheduleJson: text('schedule_json').notNull().default('[]'),
  /** 报名表单字段配置：label / required / enabled，JSON 数组。 */
  formFieldsJson: text('form_fields_json').notNull().default('[]'),
  /** 1 = 算平均分时去掉一个最高分和一个最低分（至少 3 位评委才生效）。 */
  trimExtremes: integer('trim_extremes').notNull().default(0),
  /** 1 = 当前届；换届后旧届置 0，数据各自留在这条事件下，互不串号。 */
  isCurrent: integer('is_current').notNull().default(1),
  /** 预报名未到场的一键提醒：主题与正文（独立模板）。 */
  reminderSubject: text('reminder_subject'),
  // 邮件模板里「加群按钮」跳转的 QQ 群链接；空 = 不显示按钮。
  qqGroupUrl: text('qq_group_url').notNull().default(''),
  reminderBody: text('reminder_body'),
  dimensionsJson: text('dimensions_json').notNull().default('[]'),
  /** 1 = 开启隐藏赛制复活：决赛第一轮 1v1 的败者按本轮均分复活进第二轮。 */
  revivalEnabled: integer('revival_enabled', { mode: 'boolean' }).notNull().default(false),
  /** 复活名额（1–6）；revivalEnabled 为 0 时不生效。 */
  revivalSlots: integer('revival_slots').notNull().default(2),
  /** 决赛第二轮出场顺序：singerId 数组；空 = 按第一轮名次排。晋级名单确认时按它重排，未晋级的自然剔除。 */
  final2OrderJson: text('final2_order_json').notNull().default('[]'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('competition_events_content_current_idx').on(table.contentId, table.isCurrent)
])

/** 固定三轮：初赛 → 复赛 → 决赛。每轮有自己的评委、名单与成绩。 */
export const competitionRounds = sqliteTable('competition_rounds', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  key: text('key', { enum: ['prelim', 'semi', 'final', 'final2'] }).notNull(),
  title: text('title').notNull(),
  position: integer('position').notNull(),
  status: text('status', { enum: ['draft', 'open', 'closed'] }).notNull().default('draft'),
  judgeCount: integer('judge_count').notNull().default(5),
  /** 本轮晋级下一轮的人数；决赛第一轮固定 6，决赛第二轮为 null。复赛留空表示名额待定。 */
  advanceCount: integer('advance_count'),
  /** 决赛晋级方式：rank = 整轮前六；duel = 抽签 1v1，每组胜者进第二轮。 */
  advanceMode: text('advance_mode', { enum: ['rank', 'duel'] }).notNull().default('rank'),
  /** 晋级名单确认时间；空 = 还没确认，不能发结果邮件。 */
  rosterConfirmedAt: integer('roster_confirmed_at'),
  /** 1 = 本轮结果查询通道已开（发出结果邮件后自动打开）。 */
  resultQueryOpen: integer('result_query_open').notNull().default(0),
  /** 打分精度：integer = 只能整数，decimal = 小数（只能拖滑块）。 */
  scorePrecision: text('score_precision', { enum: ['integer', 'decimal'] }).notNull().default('integer'),
  /** 本轮专用评分维度；空 = 用赛事级维度。 */
  dimensionsJson: text('dimensions_json'),
  /** 每维满分（初赛 10、复赛/决赛 20）；空 = 10。 */
  dimensionMax: integer('dimension_max'),
  /** 本轮是否去极值：空 = 沿用赛事级设置。 */
  trimExtremes: integer('trim_extremes'),
  /**
   * 顺序评分模式下的当前出场条目（competition_round_entries.id）。
   * 为空 = 未开启顺序评分，评委可自由给任意选手打分（旧行为）。
   * 非空时服务端只接受该条目的评分，全员提交后自动切到下一位。
   */
  currentEntryId: text('current_entry_id'),
  /** 1 = 后台显式开启顺序评分（评委只能评当前这位）；0 = 自由打分，指针只用于叫号台。 */
  sequentialMode: integer('sequential_mode').notNull().default(0),
  /**
   * 分场天（初赛两天）：1 / 2，空 = 不分天。
   * 非空时只在这一天的名单里顺序切人，也只收这一天的评委票。
   */
  activeDay: integer('active_day'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('competition_rounds_event_key_unique').on(table.eventId, table.key),
  index('competition_rounds_event_position_idx').on(table.eventId, table.position),
  check('competition_rounds_key_check', sql`${table.key} in ('prelim', 'semi', 'final', 'final2')`),
  check('competition_rounds_status_check', sql`${table.status} in ('draft', 'open', 'closed')`),
  check('competition_rounds_judge_count_check', sql`${table.judgeCount} between 1 and 20`),
  check('competition_rounds_advance_count_check', sql`${table.advanceCount} is null or ${table.advanceCount} between 1 and 500`),
  check('competition_rounds_advance_mode_check', sql`${table.advanceMode} in ('rank', 'duel')`)
])

export const competitionJudges = sqliteTable('competition_judges', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  roundId: text('round_id').notNull().references(() => competitionRounds.id, { onDelete: 'cascade' }),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  /** 到岗天：1 / 2，空 = 两天都在（初赛里跨两天的评委）。 */
  day: integer('day'),
  lastLoginAt: integer('last_login_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('competition_judges_username_unique').on(table.username),
  index('competition_judges_event_idx').on(table.eventId),
  index('competition_judges_round_idx').on(table.roundId)
])

export const competitionJudgeSessions = sqliteTable('competition_judge_sessions', {
  id: text('id').primaryKey(),
  judgeId: text('judge_id').notNull().references(() => competitionJudges.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  csrfTokenHash: text('csrf_token_hash').notNull(),
  expiresAt: integer('expires_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('competition_judge_sessions_token_unique').on(table.tokenHash),
  index('competition_judge_sessions_judge_idx').on(table.judgeId),
  index('competition_judge_sessions_expires_idx').on(table.expiresAt)
])

/**
 * 赛前预报名：只填姓名即可提交，其余信息到场确认正式报名时补全。
 * registered_at 非空 = 已确认为正式报名（关联选手见 competition_singers.pre_registration_id）。
 */
export const competitionPreRegistrations = sqliteTable('competition_pre_registrations', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  className: text('class_name'),
  studentNo: text('student_no'),
  phone: text('phone'),
  email: text('email'),
  qq: text('qq'),
  song: text('song'),
  /** 预报名时自选的参赛日：1 / 2，空 = 还没定。实际以现场签到当天为准。 */
  preferredDay: integer('preferred_day'),
  registeredAt: integer('registered_at'),
  createdAt: timestamp('created_at')
}, table => [
  index('competition_pre_registrations_event_name_idx').on(table.eventId, table.name)
])

/** 赛事总名单；具体某轮谁参赛由 competition_round_entries 决定。 */
export const competitionSingers = sqliteTable('competition_singers', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  song: text('song').notNull(),
  className: text('class_name'),
  remark: text('remark'),
  studentNo: text('student_no'),
  phone: text('phone'),
  email: text('email'),
  qq: text('qq'),
  /** 选手照片在对象存储里的 key（competition/photos/…）；空 = 还没传。 */
  photoKey: text('photo_key'),
  photoUpdatedAt: integer('photo_updated_at'),
  source: text('source', { enum: ['admin', 'form', 'pre'] }).notNull().default('admin'),
  /** 由预报名确认生成时，关联的预报名记录。 */
  preRegistrationId: text('pre_registration_id').references(() => competitionPreRegistrations.id, { onDelete: 'set null' }),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('competition_singers_event_order_idx').on(table.eventId, table.sortOrder),
  check('competition_singers_source_check', sql`${table.source} in ('admin', 'form', 'pre')`)
])

/** 结果邮件回执：发出邮件时给每位选手建一行，点「收到」后写 confirmed_at。 */
export const competitionEmailReceipts = sqliteTable('competition_email_receipts', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  roundKey: text('round_key', { enum: ['prelim', 'semi', 'final'] }).notNull(),
  singerId: text('singer_id').notNull().references(() => competitionSingers.id, { onDelete: 'cascade' }),
  /** 邮件里「收到」按钮带的一次性凭据。 */
  token: text('token').notNull(),
  confirmedAt: integer('confirmed_at'),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('competition_email_receipts_unique').on(table.eventId, table.roundKey, table.singerId),
  uniqueIndex('competition_email_receipts_token_unique').on(table.token),
  check('competition_email_receipts_round_check', sql`${table.roundKey} in ('prelim', 'semi', 'final')`)
])

/** 每轮结果邮件模板；发送时按选手合并字段渲染。 */
export const competitionEmailTemplates = sqliteTable('competition_email_templates', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  roundKey: text('round_key', { enum: ['prelim', 'semi', 'final'] }).notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('competition_email_templates_event_round_unique').on(table.eventId, table.roundKey),
  check('competition_email_templates_round_check', sql`${table.roundKey} in ('prelim', 'semi', 'final')`)
])

/** 邮件发送流水：每次尝试一条，用于去重、失败重发与发送状态展示。 */
export const competitionEmailSends = sqliteTable('competition_email_sends', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  roundKey: text('round_key', { enum: ['prelim', 'semi', 'final'] }).notNull(),
  singerId: text('singer_id').references(() => competitionSingers.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  status: text('status', { enum: ['sent', 'failed'] }).notNull(),
  error: text('error'),
  createdAt: timestamp('created_at')
}, table => [
  index('competition_email_sends_event_round_idx').on(table.eventId, table.roundKey),
  index('competition_email_sends_singer_idx').on(table.singerId),
  check('competition_email_sends_round_check', sql`${table.roundKey} in ('prelim', 'semi', 'final')`),
  check('competition_email_sends_status_check', sql`${table.status} in ('sent', 'failed')`)
])

/**
 * 结果邮件可插入的图片；存 base64，随邮件以 cid 内嵌发送，
 * 收到邮件不依赖外链也能直接看到图。
 */
export const competitionEmailImages = sqliteTable('competition_email_images', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  byteSize: integer('byte_size').notNull(),
  /** base64（不含 data: 前缀）。 */
  data: text('data').notNull(),
  createdAt: timestamp('created_at')
}, table => [
  index('competition_email_images_event_idx').on(table.eventId)
])

/** 每轮参赛名单与出场顺序（复赛/决赛生成时随机抽签）。 */
export const competitionRoundEntries = sqliteTable('competition_round_entries', {
  id: text('id').primaryKey(),
  roundId: text('round_id').notNull().references(() => competitionRounds.id, { onDelete: 'cascade' }),
  singerId: text('singer_id').notNull().references(() => competitionSingers.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').notNull().default(0),
  /** 从上一轮晋级时的名次，便于管理员核对。 */
  advancedFromRank: integer('advanced_from_rank'),
  /** 分场天：1 / 2，空 = 未分配（不分天的轮次一直是空）。 */
  contestDay: integer('contest_day'),
  /** 现场签到时间；空 = 还没到场，评委看不到、不占排队位置。 */
  checkedInAt: integer('checked_in_at'),
  // 这一轮实际要唱的歌：晋级后选手自己填，空 = 沿用选手库里的 song
  song: text('song'),
  /** 这一轮上传的伴奏文件（/uploads/<uuid>.<ext>，走 CDN 缓存）；空 = 还没传。 */
  accompanimentUrl: text('accompaniment_url'),
  accompanimentName: text('accompaniment_name'),
  accompanimentSize: integer('accompaniment_size'),
  /** 最近一次上传/更换伴奏的时间（毫秒） */
  accompanimentUpdatedAt: integer('accompaniment_updated_at'),
  /** 选手上传的原始文件（m4a/wav 等），导出时优先用它 */
  originalUrl: text('original_url'),
  originalName: text('original_name'),
  originalSize: integer('original_size'),
  /** 1 = 已确认晋级下一轮，0 = 未晋级，空 = 还没确认（按排名自动判定）。 */
  advanced: integer('advanced'),
  /** 1 = 由隐藏赛制复活进来（决赛第一轮败者按均分补位），0 = 正常晋级。 */
  revived: integer('revived').notNull().default(0),
  /** 复活裁定的手动勾选：1 = 后台点了复活，0 = 后台明确不复活，空 = 按败者均分自动补位。 */
  revivalPick: integer('revival_pick'),
  /** 抽签 1v1 的组号；空 = 还没分组。 */
  pairNo: integer('pair_no'),
  /** 组内位置 1 / 2；空 = 还没分组。 */
  pairSlot: integer('pair_slot'),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('competition_round_entries_round_singer_unique').on(table.roundId, table.singerId),
  uniqueIndex('competition_round_entries_pair_unique').on(table.roundId, table.pairNo, table.pairSlot),
  check('competition_round_entries_pair_slot_check', sql`${table.pairSlot} is null or ${table.pairSlot} in (1, 2)`),
  index('competition_round_entries_round_order_idx').on(table.roundId, table.sortOrder)
])

export const competitionScores = sqliteTable('competition_scores', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  roundId: text('round_id').notNull().references(() => competitionRounds.id, { onDelete: 'cascade' }),
  singerId: text('singer_id').notNull().references(() => competitionSingers.id, { onDelete: 'cascade' }),
  judgeId: text('judge_id').notNull().references(() => competitionJudges.id, { onDelete: 'cascade' }),
  dimensionsJson: text('dimensions_json').notNull().default('[]'),
  totalScore: real('total_score').notNull().default(0),
  comment: text('comment').notNull().default(''),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('competition_scores_round_singer_judge_unique').on(table.roundId, table.singerId, table.judgeId),
  index('competition_scores_event_idx').on(table.eventId),
  index('competition_scores_round_idx').on(table.roundId)
])

/**
 * 决赛两首歌：slot=1 第一轮唱，slot=2 只给前六在第二轮唱。
 * 两行一次提交、版本号一起递增，提交时带 revision 做乐观锁，
 * 避免两个窗口同时改时把别人已经领先的那版覆盖掉。
 */
export const competitionFinalSongs = sqliteTable('competition_final_songs', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  singerId: text('singer_id').notNull().references(() => competitionSingers.id, { onDelete: 'cascade' }),
  /** 1 = 第一轮曲目；2 = 第二轮曲目。 */
  slot: integer('slot').notNull(),
  song: text('song').notNull(),
  /** 这一首歌对应的 MP4 背景视频，存 cos:<objectKey>；空 = 还没传。 */
  videoUrl: text('video_url'),
  videoName: text('video_name'),
  videoSize: integer('video_size'),
  videoUpdatedAt: integer('video_updated_at'),
  /**
   * 转码/换封装之前选手上传的原文件（cos:<objectKey>）；空 = 现在这份文件就是原文件。
   * 后台「下载原片」拿它：选手传的 MOV/MKV 换完封装后容易出小毛病，交付给选手时给原件。
   */
  videoOriginalUrl: text('video_original_url'),
  videoOriginalName: text('video_original_name'),
  videoOriginalSize: integer('video_original_size'),
  /** 每次成功提交 +1；客户端提交时回传它做冲突检测。 */
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('competition_final_songs_event_singer_slot_unique').on(table.eventId, table.singerId, table.slot),
  index('competition_final_songs_event_idx').on(table.eventId),
  check('competition_final_songs_slot_check', sql`${table.slot} in (1, 2)`)
])

/**
 * 人气奖投票设置：一届赛事一行。
 *
 * 二维码只带短期签名 token，不把投票资格放进链接；设备 id 优先存在浏览器
 * localStorage 的签名令牌里，HttpOnly cookie 兜底，数据库只存 HMAC 后的
 * device_hash，一人（浏览器）一票，可配置改票次数。
 */
export const competitionPopularitySettings = sqliteTable('competition_popularity_settings', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  /** 总开关；关闭后二维码和投票接口都拒绝。 */
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  title: text('title').notNull().default('人气奖投票'),
  subtitle: text('subtitle').notNull().default(''),
  /** 未填 = 开启后立即有效；填了按时间自动开/关。 */
  opensAt: integer('opens_at'),
  closesAt: integer('closes_at'),
  allowChange: integer('allow_change', { mode: 'boolean' }).notNull().default(false),
  /** 允许改票的次数；0 = 投完不能改。 */
  maxChanges: integer('max_changes').notNull().default(1),
  /** 每人最多可投票数（混合模式下为免关注基础票数）；1 = 一人一票（可改票），大于 1 = 可投多票且改票不生效。 */
  votesPerVoter: integer('votes_per_voter').notNull().default(1),
  /** 混合模式下关注公众号额外增加的票数（默认 +2，可与基础票合并投给同一人）。 */
  wechatBonusVotes: integer('wechat_bonus_votes').notNull().default(2),
  /** 多票模式下是否允许把多票投给同一位选手；false = 同一选手最多 1 票。 */
  allowRepeatVote: integer('allow_repeat_vote', { mode: 'boolean' }).notNull().default(true),
  /** 大屏二维码刷新间隔（秒）。 */
  qrRotateSeconds: integer('qr_rotate_seconds').notNull().default(30),
  /** 公众号是否要求口令；false = 关注后直接发送「投票」即可领取专属链接。 */
  passcodeRotate: integer('passcode_rotate', { mode: 'boolean' }).notNull().default(true),
  /** 投票截止前是否允许撤回自己已投的票（撤回后可重投）。 */
  allowWithdraw: integer('allow_withdraw', { mode: 'boolean' }).notNull().default(true),
  /** 公开页是否展示各候选票数；默认关闭，避免从众。 */
  showResults: integer('show_results', { mode: 'boolean' }).notNull().default(false),
  /** 不公布具体票数时，是否仍展示当前名次及距离前一名差多少票。 */
  showRankGap: integer('show_rank_gap', { mode: 'boolean' }).notNull().default(false),
  /** 大屏取码密钥；后台可以一键更换，旧大屏链接立即失效。 */
  displayKey: text('display_key').notNull(),
  /** 核验模式：wechat_mp（公众号领链接）、hybrid（人人直投+关注加票）或 device_strict（免关注降级）。 */
  authMode: text('auth_mode', { enum: ['wechat_mp', 'device_strict', 'hybrid'] }).notNull().default('wechat_mp'),
  /** 现场引导关注的公众号名称与二维码 URL（留空则展示内置默认二维码）。 */
  wechatAccountName: text('wechat_account_name').notNull().default('仰恩大学指南'),
  wechatQrUrl: text('wechat_qr_url').notNull().default(''),
  /** 公众号 __biz（或任意一篇文章链接），用于拼官方名片组件与文章落地页。 */
  wechatBiz: text('wechat_biz').notNull().default(''),
  /** 公众号原始 ID（gh_ 开头），供微信原生名片组件 mp-common-profile 使用。 */
  wechatGhId: text('wechat_gh_id').notNull().default(''),
  /** 该号任意一篇可公开打开的图文链接，微信内打不开主页时用它落地。 */
  wechatArticleUrl: text('wechat_article_url').notNull().default(''),
  /** 实时规则命中高危分值时是否自动进入冻结隔离池（不计入公开与大屏票数）。 */
  autoQuarantine: integer('auto_quarantine', { mode: 'boolean' }).notNull().default(true),
  /** AI 巡检是否直接将确认刷票作废、将复核正常冻结票放行。 */
  aiAutoModerate: integer('ai_auto_moderate', { mode: 'boolean' }).notNull().default(true),
  /**
   * 免关注首票是否强制图形验证码。免关注通道的设备与环境全由客户端自称，
   * 关掉它等于把刷票成本降回零；只在验证码本身出故障时临时关。
   */
  captchaEnabled: integer('captcha_enabled', { mode: 'boolean' }).notNull().default(true),
  /** 当前唯一有效大屏会话 cookie 的 HMAC 哈希；建新会话或轮换 key 会令旧会话失效。 */
  displaySessionHash: text('display_session_hash'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('competition_popularity_settings_event_unique').on(table.eventId),
  check('competition_popularity_settings_max_changes_check', sql`${table.maxChanges} between 0 and 20`),
  check('competition_popularity_settings_votes_per_voter_check', sql`${table.votesPerVoter} between 1 and 20`),
  check('competition_popularity_settings_wechat_bonus_votes_check', sql`${table.wechatBonusVotes} between 0 and 20`),
  check('competition_popularity_settings_qr_rotate_check', sql`${table.qrRotateSeconds} between 10 and 300`)
])

/** 人气奖选票：一台设备/微信号一行；改票只改 singer_id 并累加 version/change_count。 */
export const competitionPopularityBallots = sqliteTable('competition_popularity_ballots', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  singerId: text('singer_id').notNull().references(() => competitionSingers.id, { onDelete: 'cascade' }),
  /** HMAC(secret, device id)；不落原始 cookie，避免数据库泄露后伪造选票。 */
  deviceHash: text('device_hash').notNull(),
  /** 微信公众号 OpenID 脱敏 HMAC 哈希（仅 wechat_mp 模式填充）；赛事内唯一。 */
  voterOpenidHash: text('voter_openid_hash'),
  /** 同一设备/微信号的第几票（从 0 开始）；一人一票时恒为 0。 */
  voteIndex: integer('vote_index').notNull().default(0),
  /** 投票请求的 IP HMAC；仅用于后台风险提示，不对外返回。 */
  ipHash: text('ip_hash'),
  /** 同 IP 多设备风险标记；1 = 仅标记，不拦截。 */
  risk: integer('risk').notNull().default(0),
  /** 实时高危自动冻结隔离（0=正常，1=冻结待审）；冻结票不计入公开与大屏票数。 */
  quarantined: integer('quarantined').notNull().default(0),
  quarantinedReason: text('quarantined_reason'),
  /** 是否被管理员或 AI 作废（0=有效，1=已作废）；作废后不计入公开与大屏票数，可恢复。 */
  voided: integer('voided').notNull().default(0),
  voidedReason: text('voided_reason'),
  voidedAt: integer('voided_at'),
  voidedBy: text('voided_by'),
  /** 实时规则风控分 0-100 与命中的原因列表。 */
  suspicionScore: integer('suspicion_score').notNull().default(0),
  suspicionReasonsJson: text('suspicion_reasons_json').notNull().default('[]'),
  /** 脱敏浏览器摘要（如 iOS/WeChat）与软特征哈希、页面停留毫秒。 */
  uaSummary: text('ua_summary'),
  envHash: text('env_hash'),
  /** 浏览器综合指纹哈希（canvas/WebGL/字体/Audio/MIME）；不参与实时评分，仅巡检识别同指纹切身份。 */
  clientFp: text('client_fp'),
  dwellMs: integer('dwell_ms'),
  changeCount: integer('change_count').notNull().default(0),
  /** 客户端回传 revision 做乐观锁；每次改票 +1。 */
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('competition_popularity_ballots_event_device_slot_unique')
    .on(table.eventId, table.deviceHash, table.voteIndex)
    .where(sql`${table.voided} = 0`),
  uniqueIndex('competition_popularity_ballots_event_openid_slot_unique')
    .on(table.eventId, table.voterOpenidHash, table.voteIndex)
    .where(sql`${table.voterOpenidHash} is not null and ${table.voided} = 0`),
  index('competition_popularity_ballots_event_singer_idx').on(table.eventId, table.singerId),
  index('competition_popularity_ballots_event_ip_idx').on(table.eventId, table.ipHash, table.createdAt),
  index('competition_popularity_ballots_event_env_idx').on(table.eventId, table.envHash),
  index('competition_popularity_ballots_event_ip_fp_singer_idx').on(table.eventId, table.ipHash, table.clientFp, table.singerId),
  index('competition_popularity_ballots_event_voided_idx').on(table.eventId, table.voided, table.createdAt),
  index('competition_popularity_ballots_event_quarantined_idx').on(table.eventId, table.quarantined, table.createdAt)
])

/**
 * 人气奖页面访问日志：投票页/大屏页每次打开都落一条，带设备型号、浏览器、系统与 IP。
 * 与投票/关注分开记，是因为「有多少人来看」和「有多少人真投」是两条独立漏斗。
 */
export const competitionPopularityVisits = sqliteTable('competition_popularity_visits', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull(),
  /** vote | display | miniapp */
  page: text('page').notNull().default('vote'),
  /** wechat（带专属票 vt 进来）| miniapp | direct */
  source: text('source').notNull().default('direct'),
  ip: text('ip').notNull().default(''),
  country: text('country').notNull().default(''),
  region: text('region').notNull().default(''),
  city: text('city').notNull().default(''),
  userAgent: text('user_agent').notNull().default(''),
  deviceBrand: text('device_brand').notNull().default(''),
  deviceModel: text('device_model').notNull().default(''),
  osName: text('os_name').notNull().default(''),
  osVersion: text('os_version').notNull().default(''),
  browserName: text('browser_name').notNull().default(''),
  browserVersion: text('browser_version').notNull().default(''),
  isWechat: integer('is_wechat', { mode: 'boolean' }).notNull().default(false),
  isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
  /** 是否带着公众号签发的专属票进来（等价于「从公众号点进来」）。 */
  hasTicket: integer('has_ticket', { mode: 'boolean' }).notNull().default(false),
  visitorKey: text('visitor_key').notNull().default(''),
  referer: text('referer').notNull().default(''),
  /** 与选票同算法的 IP HMAC，用来把「访问」和「投票」对齐到同一来源。 */
  ipHash: text('ip_hash'),
  /** 浏览器环境软特征哈希；仅落库供后台聚类，不参与投票判定。 */
  envHash: text('env_hash'),
  createdAt: timestamp('created_at')
}, table => [
  index('competition_popularity_visits_event_created_idx').on(table.eventId, table.createdAt),
  index('competition_popularity_visits_source_created_idx').on(table.source, table.createdAt),
  index('competition_popularity_visits_visitor_created_idx').on(table.visitorKey, table.createdAt),
  index('competition_popularity_visits_event_iphash_created_idx').on(table.eventId, table.ipHash, table.createdAt),
  index('competition_popularity_visits_event_envhash_created_idx').on(table.eventId, table.envHash, table.createdAt)
])

/** 人气奖新关注流水：一个 openid 只计一次，用来算「新关注量」与关注→投票转化。 */
export const competitionPopularityFollows = sqliteTable('competition_popularity_follows', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull(),
  voterOpenidHash: text('voter_openid_hash').notNull(),
  ip: text('ip').notNull().default(''),
  userAgent: text('user_agent').notNull().default(''),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('competition_popularity_follows_event_openid_unique').on(table.eventId, table.voterOpenidHash),
  index('competition_popularity_follows_event_created_idx').on(table.eventId, table.createdAt)
])

/** 人气奖逐票流水日志：记录每一次投票、改票与前置脚本拦截事件，支撑刷票预估与记忆 AI 巡检。 */
export const competitionPopularityVoteLogs = sqliteTable('competition_popularity_vote_logs', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  /** 赛事内连续递增序号，便于分批划窗与 AI 巡检引用。 */
  seq: integer('seq').notNull(),
  ballotId: text('ballot_id').references(() => competitionPopularityBallots.id, { onDelete: 'set null' }),
  singerId: text('singer_id').references(() => competitionSingers.id, { onDelete: 'set null' }),
  prevSingerId: text('prev_singer_id'),
  action: text('action', { enum: ['cast', 'change', 'blocked'] }).notNull(),
  blockCode: text('block_code'),
  deviceHash: text('device_hash').notNull(),
  ipHash: text('ip_hash'),
  /** 后台核对用明文 IP（投票/拦截当时的真实来源）；风控判定与聚类仍只看 ipHash。 */
  ip: text('ip').notNull().default(''),
  envHash: text('env_hash'),
  qrNonce: text('qr_nonce'),
  uaSummary: text('ua_summary').notNull().default('unknown'),
  cookiePresent: integer('cookie_present').notNull().default(0),
  dwellMs: integer('dwell_ms'),
  suspicionScore: integer('suspicion_score').notNull().default(0),
  suspicionReasonsJson: text('suspicion_reasons_json').notNull().default('[]'),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch() * 1000)`)
}, table => [
  uniqueIndex('competition_popularity_vote_logs_event_seq_unique').on(table.eventId, table.seq),
  index('competition_popularity_vote_logs_event_created_idx').on(table.eventId, table.createdAt),
  index('competition_popularity_vote_logs_event_singer_idx').on(table.eventId, table.singerId, table.createdAt),
  index('competition_popularity_vote_logs_ballot_idx').on(table.ballotId),
  check('competition_popularity_vote_logs_action_check', sql`${table.action} in ('cast', 'change', 'blocked')`)
])

/** 记忆 AI 巡检记录：按微批或单票对投票日志巡检，并将精炼记忆传递给后续批次。 */
export const competitionPopularityInspections = sqliteTable('competition_popularity_inspections', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => competitionEvents.id, { onDelete: 'cascade' }),
  mode: text('mode', { enum: ['auto-batch', 'manual-batch', 'single-log', 'singer-focus'] }).notNull(),
  fromSeq: integer('from_seq').notNull(),
  toSeq: integer('to_seq').notNull(),
  targetLogId: text('target_log_id'),
  targetSingerId: text('target_singer_id'),
  logCount: integer('log_count').notNull(),
  verdict: text('verdict', { enum: ['clean', 'watch', 'suspect'] }).notNull(),
  confidence: integer('confidence').notNull().default(0),
  estimatedBrushInBatch: integer('estimated_brush_in_batch').notNull().default(0),
  headline: text('headline').notNull(),
  findingsJson: text('findings_json').notNull().default('[]'),
  flaggedSeqsJson: text('flagged_seqs_json').notNull().default('[]'),
  memoryNote: text('memory_note').notNull().default(''),
  model: text('model').notNull().default(''),
  triggerSource: text('trigger_source', { enum: ['auto', 'manual'] }).notNull().default('manual'),
  createdByAdminId: text('created_by_admin_id'),
  autoVoidedCount: integer('auto_voided_count').notNull().default(0),
  autoReleasedCount: integer('auto_released_count').notNull().default(0),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch() * 1000)`)
}, table => [
  index('competition_popularity_inspections_event_created_idx').on(table.eventId, table.createdAt),
  check('competition_popularity_inspections_mode_check', sql`${table.mode} in ('auto-batch', 'manual-batch', 'single-log', 'singer-focus')`),
  check('competition_popularity_inspections_verdict_check', sql`${table.verdict} in ('clean', 'watch', 'suspect')`),
  check('competition_popularity_inspections_trigger_check', sql`${table.triggerSource} in ('auto', 'manual')`)
])

/**
 * 校园热点（signal）事件表。
 *
 * 一行 = 一件"很多份材料在说的是同一件事"。热度按事件算，不按文章算：
 * 48 小时窗口内每个独立来源只算一次，24 小时半衰（见 server/modules/signal/heat.ts）。
 */
export const signalEvents = sqliteTable('signal_events', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  category: text('category').notNull().default('campus'),
  status: text('status', { enum: ['published', 'archived'] }).notNull().default('published'),
  heat: real('heat').notNull().default(0),
  heatPrev: real('heat_prev').notNull().default(0),
  trend: text('trend', { enum: ['new', 'up', 'down', 'flat'] }).notNull().default('flat'),
  sourceCount: integer('source_count').notNull().default(0),
  itemCount: integer('item_count').notNull().default(0),
  score: real('score').notNull().default(0),
  tier: text('tier', { enum: ['A', 'B', 'C'] }).notNull().default('C'),
  firstSeenAt: integer('first_seen_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  reportedAt: integer('reported_at'),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('signal_events_slug_unique').on(table.slug),
  index('signal_events_status_heat_idx').on(table.status, table.heat),
  index('signal_events_last_seen_idx').on(table.lastSeenAt),
  check('signal_events_status_check', sql`${table.status} in ('published', 'archived')`),
  check('signal_events_trend_check', sql`${table.trend} in ('new', 'up', 'down', 'flat')`),
  check('signal_events_tier_check', sql`${table.tier} in ('A', 'B', 'C')`)
])

/**
 * 事件成员：一份材料（通知或已入库的官方文档）只属于一个事件。
 * 两次独立评分的原始结果都留在这里，改门槛可以只看不回跑。
 */
export const signalEventItems = sqliteTable('signal_event_items', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => signalEvents.id, { onDelete: 'cascade' }),
  itemKind: text('item_kind', { enum: ['notice', 'document'] }).notNull(),
  itemId: text('item_id').notNull(),
  sourceId: text('source_id').references(() => sources.id, { onDelete: 'set null' }),
  url: text('url').notNull(),
  title: text('title').notNull(),
  excerpt: text('excerpt').notNull().default(''),
  publishedAt: integer('published_at'),
  score: real('score').notNull().default(0),
  scoreA: real('score_a').notNull().default(0),
  scoreB: real('score_b').notNull().default(0),
  tier: text('tier', { enum: ['A', 'B', 'C'] }).notNull().default('C'),
  similarity: real('similarity').notNull().default(0),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('signal_event_items_identity_unique').on(table.itemKind, table.itemId),
  index('signal_event_items_event_idx').on(table.eventId),
  index('signal_event_items_source_idx').on(table.sourceId),
  check('signal_event_items_kind_check', sql`${table.itemKind} in ('notice', 'document')`),
  check('signal_event_items_tier_check', sql`${table.tier} in ('A', 'B', 'C')`)
])

/** 日报/周报/月报：规则化编排，不调模型；同一周期只生成一次。 */
export const signalReports = sqliteTable('signal_reports', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['daily', 'weekly', 'monthly'] }).notNull(),
  periodKey: text('period_key').notNull(),
  title: text('title').notNull(),
  payloadJson: text('payload_json').notNull().default('{}'),
  itemCount: integer('item_count').notNull().default(0),
  generatedAt: integer('generated_at').notNull(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('signal_reports_period_unique').on(table.kind, table.periodKey),
  index('signal_reports_kind_generated_idx').on(table.kind, table.generatedAt),
  check('signal_reports_kind_check', sql`${table.kind} in ('daily', 'weekly', 'monthly')`)
])

/**
 * 地点留言与打卡。
 *
 * 和 `place_reviews` 分开：评价是「一个访客对一个地点一条、带 1-5 分」，
 * 留言是「随便说几句、可以反复」，打卡是「今天到过这里」。
 * 三者混在一张表会让「每人一条」的唯一索引直接挡掉留言和打卡。
 *
 * `images` 存 JSON 数组，元素是 `/uploads/<uuid>.<ext>`（见 utils/uploaded-images）。
 * `place_id` 不设外键：地图里的地点来自高德导入、目录种子和数据库三处，
 * 大部分不是 `places` 表的行（与 place_reviews 同一约定）。
 */
export const placeMoments = sqliteTable('place_moments', {
  id: text('id').primaryKey(),
  placeId: text('place_id').notNull(),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  anonymousKey: text('anonymous_key'),
  kind: text('kind', { enum: ['comment', 'checkin'] }).notNull().default('comment'),
  body: text('body').notNull().default(''),
  images: text('images').notNull().default('[]'),
  // 本地日期（Asia/Shanghai），用于「同一个人同一天同一个地点只算一次打卡」。
  dayKey: text('day_key').notNull().default(''),
  // 审计与 AI 巡检（与 bus_moments 同构）：ip 仅 admin 可见（visitors.lastIp 口径）；
  // ai_checked_at 为 NULL 表示未巡检；ai_category 非空 = AI 判违规；撤回/恢复人写
  // moderated_by（'ai' 或 admin id）与 moderation_reason。
  ip: text('ip'),
  aiCheckedAt: integer('ai_checked_at'),
  aiCategory: text('ai_category'),
  aiReason: text('ai_reason'),
  moderatedBy: text('moderated_by'),
  moderationReason: text('moderation_reason'),
  status: text('status', { enum: ['pending', 'approved', 'rejected'] }).notNull().default('approved'),
  createdAt: timestamp('created_at')
}, table => [
  index('place_moments_place_created_idx').on(table.placeId, table.createdAt),
  index('place_moments_status_created_idx').on(table.status, table.createdAt),
  // 只对打卡建唯一：留言的 day_key 是 ''，带上留言会互相撞车（SQLite 的
  // 多列唯一索引里 NULL 互不相等，所以不用 NULL 兜底，直接用部分索引）。
  uniqueIndex('place_moments_checkin_day_unique')
    .on(table.placeId, table.dayKey, table.anonymousKey)
    .where(sql`${table.kind} = 'checkin'`),
  check('place_moments_kind_check', sql`${table.kind} in ('comment', 'checkin')`),
  check('place_moments_status_check', sql`${table.status} in ('pending', 'approved', 'rejected')`)
])

/**
 * 校车留言板，按车号（云一卡通 car_name，如「1」「2」）分区。
 *
 * 与 place_moments 分表：分区键不同（车号 vs 地点），且校车留言没有打卡与
 * 图片，纯文字。按 `bus_name` 聚合而不是 routeId:busName——同一辆车往返
 * 两个方向时 routeId 不同，按车号聚合才符合「讨论 3 号车」的直觉；
 * `route_name` 只记录发帖时的线路方向作上下文，不参与分区。
 * `user_id`/`anonymous_key` 与 place_moments 同约定。
 */
export const busMoments = sqliteTable('bus_moments', {
  id: text('id').primaryKey(),
  busName: text('bus_name').notNull(),
  routeName: text('route_name').notNull().default(''),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  anonymousKey: text('anonymous_key'),
  body: text('body').notNull(),
  // 审计与 AI 巡检（与 place_moments 同构，口径见那张表的注释）。
  ip: text('ip'),
  aiCheckedAt: integer('ai_checked_at'),
  aiCategory: text('ai_category'),
  aiReason: text('ai_reason'),
  moderatedBy: text('moderated_by'),
  moderationReason: text('moderation_reason'),
  status: text('status', { enum: ['pending', 'approved', 'rejected'] }).notNull().default('approved'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('bus_moments_bus_created_idx').on(table.busName, table.createdAt),
  index('bus_moments_status_created_idx').on(table.status, table.createdAt),
  check('bus_moments_status_check', sql`${table.status} in ('pending', 'approved', 'rejected')`)
])

/**
 * 社团/部门活动。没有挂到 contents.kind 上：内容表的 kind 是封闭枚举，且发布
 * 需要来源与核验时间，活动的时间/地点/审核语义完全不同。组织身份仍指向
 * contents 行，一处组织页面只对应一个后台账号。
 *
 * photos_json 存最多 9 个上传后的 URL（第一张为封面）；活动不需要按图片反查，
 * 单独建表只会多一次 join。
 */
export const activities = sqliteTable('activities', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  organizationContentId: text('organization_content_id')
    .notNull()
    .references(() => contents.id, { onDelete: 'cascade' }),
  placeId: text('place_id').references(() => places.id, { onDelete: 'set null' }),
  room: text('room'),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull().default(''),
  photosJson: text('photos_json').notNull().default('[]'),
  startsAt: integer('starts_at').notNull(),
  endsAt: integer('ends_at'),
  status: text('status', {
    enum: ['draft', 'pending', 'published', 'rejected', 'archived']
  }).notNull().default('draft'),
  submittedAt: integer('submitted_at'),
  reviewedBy: text('reviewed_by').references(() => adminUsers.id, { onDelete: 'set null' }),
  reviewedAt: integer('reviewed_at'),
  reviewNote: text('review_note'),
  publishedAt: integer('published_at'),
  createdByAdminId: text('created_by_admin_id')
    .references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('activities_slug_unique').on(table.slug),
  index('activities_org_status_idx').on(table.organizationContentId, table.status),
  index('activities_place_status_idx').on(table.placeId, table.status, table.startsAt),
  index('activities_public_idx').on(table.status, table.startsAt),
  check(
    'activities_status_check',
    sql`${table.status} in ('draft', 'pending', 'published', 'rejected', 'archived')`
  ),
  check(
    'activities_time_check',
    sql`${table.endsAt} is null or ${table.endsAt} >= ${table.startsAt}`
  )
])

/**
 * 活动留言。和 place_moments 分开：地点留言按地点聚合，活动留言按活动聚合，
 * 两者生命周期不同（活动结束/归档后留言仍应跟着活动走，地点还在）。
 *
 * images 与 place_moments 同口径：JSON 数组，最多 3 张，元素只接受
 * `/uploads/<uuid>.<ext>`。status=hidden 预留给后续治理，当前创建即 approved。
 */
export const activityComments = sqliteTable('activity_comments', {
  id: text('id').primaryKey(),
  activityId: text('activity_id').notNull()
    .references(() => activities.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  anonymousKey: text('anonymous_key'),
  body: text('body').notNull().default(''),
  images: text('images').notNull().default('[]'),
  ip: text('ip'),
  status: text('status', { enum: ['approved', 'hidden'] }).notNull().default('approved'),
  createdAt: timestamp('created_at')
}, table => [
  index('activity_comments_activity_created_idx').on(table.activityId, table.createdAt),
  index('activity_comments_status_created_idx').on(table.status, table.createdAt),
  check('activity_comments_status_check', sql`${table.status} in ('approved', 'hidden')`)
])

/**
 * 计算机协会独立官网全局配置与部门配置。
 * 关联 contents.id（computer-association）以便与现有组织身份与活动/纳新联动，
 * 但表内仅存储计协官网自主发布的文案、部门架构和联系信息。
 */
export const yeucaSiteSettings = sqliteTable('yeuca_site_settings', {
  id: text('id').primaryKey(),
  contentId: text('content_id').references(() => contents.id, { onDelete: 'set null' }),
  campus: text('campus').notNull().default('福建泉州 · 仰恩大学洛江校区'),
  tagline: text('tagline').notNull(),
  intro: text('intro').notNull(),
  recruitNote: text('recruit_note').notNull().default(''),
  contactNote: text('contact_note').notNull().default(''),
  groupQrUrl: text('group_qr_url').notNull().default(''),
  departmentsJson: text('departments_json').notNull().default('[]'),
  extrasJson: text('extras_json').notNull().default('{}'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('yeuca_site_settings_content_unique').on(table.contentId)
])

/** 计算机协会官网动态与技术笔记（由计协独立后台直接发布，无死数据）。 */
export const yeucaPosts = sqliteTable('yeuca_posts', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  kind: text('kind', { enum: ['news', 'resource'] }).notNull().default('news'),
  deptName: text('dept_name').notNull().default('AI 部'),
  category: text('category').notNull().default(''),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull().default(''),
  tagsJson: text('tags_json').notNull().default('[]'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
  publishedAt: integer('published_at'),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('yeuca_posts_slug_unique').on(table.slug),
  index('yeuca_posts_kind_status_idx').on(table.kind, table.status, table.publishedAt),
  check('yeuca_posts_kind_check', sql`${table.kind} in ('news', 'resource')`),
  check('yeuca_posts_status_check', sql`${table.status} in ('draft', 'published', 'archived')`)
])

/** 计算机协会官网实战项目展示。 */
export const yeucaProjects = sqliteTable('yeuca_projects', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  deptName: text('dept_name').notNull().default('AI 部'),
  track: text('track').notNull().default('AI / Agent'),
  status: text('status', { enum: ['active', 'maintaining', 'planning'] }).notNull().default('active'),
  summary: text('summary').notNull(),
  highlightsJson: text('highlights_json').notNull().default('[]'),
  stackJson: text('stack_json').notNull().default('[]'),
  previewImage: text('preview_image').notNull().default(''),
  repoUrl: text('repo_url').notNull().default(''),
  demoUrl: text('demo_url').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  isPublished: integer('is_published', { mode: 'boolean' }).notNull().default(true),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('yeuca_projects_pub_order_idx').on(table.isPublished, table.sortOrder),
  check('yeuca_projects_status_check', sql`${table.status} in ('active', 'maintaining', 'planning')`)
])

/** 仰恩大学计算机协会成员台账与开放注册白名单。 */
export const yeucaMembers = sqliteTable('yeuca_members', {
  id: text('id').primaryKey(),
  studentNo: text('student_no').notNull(),
  name: text('name').notNull(),
  gradeMajorClass: text('grade_major_class').notNull().default(''),
  department: text('department').notNull().default(''),
  roleTitle: text('role_title').notNull().default('会员'),
  term: text('term').notNull().default(''),
  phone: text('phone').notNull().default(''),
  qq: text('qq').notNull().default(''),
  email: text('email').notNull().default(''),
  gitUsername: text('git_username').notNull().default(''),
  gitUserId: integer('git_user_id'),
  gitSynced: integer('git_synced', { mode: 'boolean' }).notNull().default(false),
  gitSyncError: text('git_sync_error').notNull().default(''),
  memberStatus: text('member_status', { enum: ['pending', 'active', 'disabled'] }).notNull().default('pending'),
  passwordHash: text('password_hash').notNull().default(''),
  bio: text('bio').notNull().default(''),
  skillsJson: text('skills_json').notNull().default('[]'),
  notes: text('notes').notNull().default(''),
  recruitSubmissionId: text('recruit_submission_id'),
  registeredAt: integer('registered_at'),
  lastLoginAt: integer('last_login_at'),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('yeuca_members_student_no_unique').on(table.studentNo),
  uniqueIndex('yeuca_members_git_username_unique').on(table.gitUsername).where(sql`${table.gitUsername} != ''`),
  index('yeuca_members_status_dept_idx').on(table.memberStatus, table.department),
  check('yeuca_members_status_check', sql`${table.memberStatus} in ('pending', 'active', 'disabled')`)
])

/** 计协成员登录会话（服务官网会员中心与活动操作）。 */
export const yeucaMemberSessions = sqliteTable('yeuca_member_sessions', {
  id: text('id').primaryKey(),
  memberId: text('member_id').notNull().references(() => yeucaMembers.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  expiresAt: integer('expires_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  userAgent: text('user_agent').notNull().default(''),
  createdAt: timestamp('created_at')
}, table => [
  uniqueIndex('yeuca_member_sessions_token_unique').on(table.tokenHash),
  index('yeuca_member_sessions_member_idx').on(table.memberId),
  index('yeuca_member_sessions_expires_idx').on(table.expiresAt)
])

/** 计协独立直管活动排期（可直接创建、编辑、发布及管理会员报名签到）。 */
export const yeucaActivities = sqliteTable('yeuca_activities', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  deptName: text('dept_name').notNull().default('协会全体'),
  category: text('category').notNull().default('技术培训'),
  summary: text('summary').notNull(),
  body: text('body').notNull().default(''),
  placeName: text('place_name').notNull().default('校内场地 / 群内通知'),
  room: text('room').notNull().default(''),
  startsAt: integer('starts_at').notNull(),
  endsAt: integer('ends_at'),
  allowRegistration: integer('allow_registration', { mode: 'boolean' }).notNull().default(true),
  maxParticipants: integer('max_participants').notNull().default(0),
  status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('published'),
  photosJson: text('photos_json').notNull().default('[]'),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('yeuca_activities_slug_unique').on(table.slug),
  index('yeuca_activities_status_start_idx').on(table.status, table.startsAt),
  check('yeuca_activities_status_check', sql`${table.status} in ('draft', 'published', 'archived')`)
])

/** 计协会员活动报名与签到记录。 */
export const yeucaActivityRegistrations = sqliteTable('yeuca_activity_registrations', {
  id: text('id').primaryKey(),
  activityId: text('activity_id').notNull().references(() => yeucaActivities.id, { onDelete: 'cascade' }),
  memberId: text('member_id').notNull().references(() => yeucaMembers.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ['registered', 'checked_in', 'cancelled'] }).notNull().default('registered'),
  note: text('note').notNull().default(''),
  checkedInAt: integer('checked_in_at'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('yeuca_activity_reg_unique').on(table.activityId, table.memberId),
  index('yeuca_activity_reg_member_idx').on(table.memberId)
])

/**
 * 计协官网访问记录。页面由 nginx 直出，前端埋点记 page_view；
 * 公开接口由中间件记 api，两条来源统一进这张表，后台按 IP / 路径 / 时间切片看流量。
 */
export const yeucaVisits = sqliteTable('yeuca_visits', {
  id: text('id').primaryKey(),
  visitorId: text('visitor_id').notNull().default(''),
  ip: text('ip').notNull().default(''),
  country: text('country').notNull().default(''),
  region: text('region').notNull().default(''),
  city: text('city').notNull().default(''),
  userAgent: text('user_agent').notNull().default(''),
  isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
  botName: text('bot_name').notNull().default(''),
  action: text('action').notNull().default('page_view'),
  path: text('path').notNull().default('/'),
  method: text('method').notNull().default('GET'),
  status: integer('status'),
  durationMs: integer('duration_ms'),
  referer: text('referer').notNull().default(''),
  origin: text('origin').notNull().default(''),
  createdAt: timestamp('created_at')
}, table => [
  index('yeuca_visits_created_idx').on(table.createdAt),
  index('yeuca_visits_ip_created_idx').on(table.ip, table.createdAt),
  index('yeuca_visits_path_created_idx').on(table.path, table.createdAt),
  index('yeuca_visits_visitor_created_idx').on(table.visitorId, table.createdAt),
  index('yeuca_visits_bot_created_idx').on(table.isBot, table.createdAt)
])

/** 计协官网 IP 封禁表：拦的是来源地址，过期后自动失效。 */
export const yeucaIpBans = sqliteTable('yeuca_ip_bans', {
  ip: text('ip').primaryKey(),
  reason: text('reason').notNull().default(''),
  hits: integer('hits').notNull().default(0),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  expiresAt: integer('expires_at'),
  bannedByAdminId: text('banned_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('yeuca_ip_bans_active_idx').on(table.isActive, table.expiresAt)
])

/** 计协分部部长后台账号绑定表：由计协总管或平台超管创建，按所属部门隔离管理范围。 */
export const yeucaDepartmentAdmins = sqliteTable('yeuca_department_admins', {
  adminUserId: text('admin_user_id').primaryKey().references(() => adminUsers.id, { onDelete: 'cascade' }),
  contentId: text('content_id').notNull().references(() => contents.id, { onDelete: 'cascade' }),
  departmentName: text('department_name').notNull(),
  title: text('title').notNull().default('部长'),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('yeuca_dept_admins_content_idx').on(table.contentId),
  index('yeuca_dept_admins_dept_idx').on(table.departmentName)
])

/** 计协校园寻宝活动全局控制参数（单行 default 配置）。 */
export const yeucaTreasureConfig = sqliteTable('yeuca_treasure_config', {
  id: text('id').primaryKey(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  title: text('title').notNull().default('仰恩校园实景寻宝 · 计协联合集章'),
  subtitle: text('subtitle').notNull().default('到指定地标半径内定位并核对现场暗号，或试玩探索全校点位。'),
  goalCount: integer('goal_count').notNull().default(5),
  requireMember: integer('require_member', { mode: 'boolean' }).notNull().default(false),
  updatedByAdminId: text('updated_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
})

/** 计协校园寻宝活动动态点位与题库表（总管可管全校，部长仅限操作自己部门名下点位）。 */
export const yeucaTreasurePoints = sqliteTable('yeuca_treasure_points', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  alias: text('alias').notNull().default(''),
  kind: text('kind', { enum: ['chest', 'oculus', 'finish', 'taffy', 'classroom'] }).notNull().default('chest'),
  deptName: text('dept_name').notNull().default('协会全体'),
  landmark: text('landmark').notNull(),
  room: text('room').notNull().default(''),
  region: text('region', { enum: ['new', 'old'] }).notNull().default('new'),
  lng: real('lng').notNull(),
  lat: real('lat').notNull(),
  radiusMeters: integer('radius_meters').notNull().default(20),
  verifyMode: text('verify_mode', { enum: ['gps_answer', 'gps_only', 'answer_or_trial'] }).notNull().default('gps_answer'),
  clue: text('clue').notNull(),
  question: text('question').notNull().default(''),
  answer: text('answer').notNull().default(''),
  characterKey: text('character_key').notNull().default(''),
  glyph: text('glyph').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(100),
  isPublished: integer('is_published', { mode: 'boolean' }).notNull().default(true),
  createdByAdminId: text('created_by_admin_id').references(() => adminUsers.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  index('yeuca_treasure_points_dept_idx').on(table.deptName),
  index('yeuca_treasure_points_pub_idx').on(table.isPublished, table.sortOrder)
])

/** 计协校园寻宝统一集章表：兼容计协会员（yeuca_member）及迎新用户（user）。 */
export const yeucaTreasureStamps = sqliteTable('yeuca_treasure_stamps', {
  id: text('id').primaryKey(),
  pointId: text('point_id').notNull().references(() => yeucaTreasurePoints.id, { onDelete: 'cascade' }),
  actorType: text('actor_type', { enum: ['yeuca_member', 'user'] }).notNull(),
  actorId: text('actor_id').notNull(),
  actorLabel: text('actor_label').notNull().default(''),
  verifyMode: text('verify_mode').notNull().default('gps_answer'),
  distanceMeters: real('distance_meters'),
  lng: real('lng'),
  lat: real('lat'),
  accuracy: real('accuracy'),
  collectedAt: integer('collected_at').notNull()
}, table => [
  uniqueIndex('yeuca_treasure_stamps_actor_point_unique').on(table.actorType, table.actorId, table.pointId),
  index('yeuca_treasure_stamps_point_idx').on(table.pointId),
  index('yeuca_treasure_stamps_collected_idx').on(table.collectedAt)
])

/** 第三方投票平台（目前是金数据）同步来的投票明细，(provider, recordId) 唯一做幂等。 */
export const thirdPartyVoteRecords = sqliteTable('third_party_vote_records', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull().default('jinshuju'),
  formToken: text('form_token').notNull(),
  recordId: text('record_id').notNull(),
  optionId: text('option_id').notNull(),
  voterRef: text('voter_ref'),
  ipHash: text('ip_hash'),
  ipCidr: text('ip_cidr'),
  uaSummary: text('ua_summary'),
  votedAt: integer('voted_at').notNull(),
  fillSeconds: integer('fill_seconds'),
  score: integer('score').notNull().default(0),
  flagsJson: text('flags_json').notNull().default('[]'),
  status: text('status', { enum: ['valid', 'watch', 'void'] }).notNull().default('valid'),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('third_party_vote_records_provider_record_unique').on(table.provider, table.recordId),
  index('third_party_vote_records_form_status_idx').on(table.formToken, table.status, table.votedAt),
  index('third_party_vote_records_option_idx').on(table.formToken, table.optionId, table.status),
  index('third_party_vote_records_ip_idx').on(table.formToken, table.ipCidr, table.votedAt),
  check('third_party_vote_records_status_check', sql`${table.status} in ('valid', 'watch', 'void')`)
])

/** 第三方投票同步游标：记录金数据的 next 游标与水位，避免重复拉全量。 */
export const thirdPartyVoteSyncStates = sqliteTable('third_party_vote_sync_states', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull().default('jinshuju'),
  formToken: text('form_token').notNull(),
  cursor: text('cursor'),
  lastSyncedAt: integer('last_synced_at'),
  lastEntryAt: integer('last_entry_at'),
  totalSynced: integer('total_synced').notNull().default(0),
  lastError: text('last_error'),
  lastErrorAt: integer('last_error_at'),
  failureStreak: integer('failure_streak').notNull().default(0),
  totalFailures: integer('total_failures').notNull().default(0),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at')
}, table => [
  uniqueIndex('third_party_vote_sync_states_provider_form_unique').on(table.provider, table.formToken)
])
