alter table public.game_character
    add column is_public boolean not null default true;
