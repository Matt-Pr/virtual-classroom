begin;

alter table presentation_strokes add column if not exists element jsonb;
alter table presentation_ink_history add column if not exists previous_strokes jsonb;

create unique index if not exists presentation_element_id
    on presentation_strokes(session_id, id) where element is not null;
create index if not exists presentation_element_bounds
    on presentation_strokes using gist (
        box(
            point((element->>'x')::float8, (element->>'y')::float8),
            point((element->>'x')::float8 + (element->>'w')::float8, (element->>'y')::float8 + (element->>'h')::float8)
        )
    ) where element is not null;

commit;
