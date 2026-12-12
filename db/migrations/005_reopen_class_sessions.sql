alter table classroom_moderation_events
  drop constraint if exists classroom_moderation_events_action_check;

alter table classroom_moderation_events
  add constraint classroom_moderation_events_action_check
  check (action in ('removed', 'banned', 'unbanned', 'permissions', 'ended', 'reopened'));
