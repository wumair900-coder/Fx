alter table users add column if not exists subscription_tier text not null default 'free';
alter table users add column if not exists subscription_expires_at timestamptz;
alter table users add column if not exists banned boolean not null default false;
alter table users add column if not exists muted_until timestamptz;
alter table users add column if not exists ban_reason text;

create table if not exists stories (
  id text primary key,
  user_id text not null,
  kind text not null,
  body text,
  media_id text,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  moderated_at timestamptz,
  moderated_by text
);
create index if not exists stories_user_idx on stories (user_id, created_at desc);
create index if not exists stories_expires_idx on stories (expires_at);
create index if not exists stories_status_idx on stories (status, expires_at);

create table if not exists story_media (
  id text primary key,
  user_id text not null,
  mime_type text not null,
  byte_size integer not null,
  data_base64 text not null,
  created_at timestamptz not null default now()
);

create table if not exists story_likes (
  story_id text not null,
  user_id text not null,
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);

create table if not exists story_replies (
  id text primary key,
  story_id text not null,
  user_id text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists story_replies_story_idx on story_replies (story_id, created_at);

create table if not exists chat_rooms (
  id text primary key,
  title text not null,
  kind text not null,
  min_tier text not null default 'free',
  created_at timestamptz not null default now()
);

insert into chat_rooms (id, title, kind, min_tier) values
  ('GENERAL', 'General', 'public', 'free'),
  ('BTC_USDT', 'BTC/USDT', 'coin', 'premium'),
  ('ETH_USDT', 'ETH/USDT', 'coin', 'premium'),
  ('SOL_USDT', 'SOL/USDT', 'coin', 'premium'),
  ('LONG', 'LONG signals', 'signal', 'vip'),
  ('SHORT', 'SHORT signals', 'signal', 'vip')
on conflict (id) do nothing;

create table if not exists chat_messages (
  id text primary key,
  room_id text not null,
  user_id text not null,
  body text not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by text
);
create index if not exists chat_messages_room_idx on chat_messages (room_id, created_at desc);
create index if not exists chat_messages_user_idx on chat_messages (user_id, created_at desc);

create table if not exists chat_reports (
  id text primary key,
  reporter_id text not null,
  message_id text,
  reported_user_id text,
  reason text not null,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text
);
create index if not exists chat_reports_status_idx on chat_reports (status, created_at desc);

create table if not exists user_blocks (
  blocker_id text not null,
  blocked_id text not null,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

create table if not exists announcements (
  id text primary key,
  title text not null,
  body text not null,
  active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists announcements_active_idx on announcements (active, created_at desc);

create table if not exists subscription_events (
  id text primary key,
  user_id text not null,
  tier text not null,
  action text not null,
  expires_at timestamptz,
  actor_id text,
  note text,
  created_at timestamptz not null default now()
);

insert into app_settings (key, value) values
  ('notify_signals', '1'),
  ('notify_chat', '1'),
  ('notify_stories', '1'),
  ('notify_announcements', '1')
on conflict (key) do nothing;
