-- Additive WhatsApp-style story fields. Never drop or rewrite existing tables.
alter table stories add column if not exists media_type text;
alter table stories add column if not exists image_data text;
alter table stories add column if not exists caption text;
alter table stories add column if not exists bg_gradient text;
alter table stories add column if not exists signal_snapshot jsonb;
alter table stories add column if not exists viewer_count integer not null default 0;

create table if not exists story_views (
  story_id text not null,
  viewer_key text not null,
  user_id text,
  created_at timestamptz not null default now(),
  primary key (story_id, viewer_key)
);
create index if not exists story_views_story_idx on story_views (story_id);
create index if not exists stories_viewer_count_idx on stories (viewer_count);
