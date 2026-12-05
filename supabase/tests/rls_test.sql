\set ON_ERROR_STOP off
\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'
\echo '--- 1. A creates a room, B can see it'
set role authenticated; select set_config('request.jwt.claim.sub', :'A', false);
insert into rooms (code, host_peer, host_name, mode, seed) values ('ABCDE','fighter-ABCDE','Alice','coop',123456) returning code, status, player_count, max_players;
reset role; select set_config('request.jwt.claim.sub', :'B', false); set role authenticated;
select count(*) as b_sees from rooms;
\echo '--- 2. B cannot update or delete As room (expect 0 rows)'
update rooms set player_count = 3 where code='ABCDE';
delete from rooms where code='ABCDE';
\echo '--- 3. B cannot forge host_user (expect permission denied)'
insert into rooms (code, host_user, host_peer, mode, seed) values ('ZZZZZ', :'A', 'fighter-ZZZZZ','coop',1);
\echo '--- 4. duplicate live code (expect unique violation)'
insert into rooms (code, host_peer, mode, seed) values ('ABCDE','fighter-ABCDE','coop',1);
\echo '--- 5. stale room hidden from B but visible to its host'
reset role; update rooms set heartbeat = now() - interval '90 seconds';
select set_config('request.jwt.claim.sub', :'B', false); set role authenticated;
select count(*) as b_sees_stale from rooms;
reset role; select set_config('request.jwt.claim.sub', :'A', false); set role authenticated;
select count(*) as a_sees_own_stale from rooms;
\echo '--- 6. host creating a second room replaces the first'
insert into rooms (code, host_peer, mode, seed) values ('FGHJK','fighter-FGHJK','pvp',9);
select code from rooms where host_user = :'A';
\echo '--- 7. heartbeat: B cannot touch As room; A can, count is capped at max_players'
reset role; select set_config('request.jwt.claim.sub', :'B', false); set role authenticated;
select room_heartbeat((select id from rooms where code='FGHJK'), 3);
reset role; select player_count as after_b_attempt from rooms where code='FGHJK';
select set_config('request.jwt.claim.sub', :'A', false); set role authenticated;
select room_heartbeat((select id from rooms where code='FGHJK'), 99);
select player_count as after_a_heartbeat_99, (now() - heartbeat) < interval '5 seconds' as fresh from rooms where code='FGHJK';
\echo '--- 8. invalid code format (expect check violation)'
insert into rooms (code, host_peer, mode, seed) values ('abc','fighter-abc','coop',1);
\echo '--- 9. anon role has no access (expect permission denied)'
reset role; set role anon; select count(*) from rooms;
\echo '--- 10. insert trigger removes rooms whose host vanished 3 minutes ago'
reset role;
insert into rooms (code, host_user, host_peer, mode, seed, heartbeat) values ('STALE','22222222-2222-2222-2222-222222222222','fighter-STALE','coop',1, now() - interval '3 minutes');
select set_config('request.jwt.claim.sub', :'A', false); set role authenticated;
insert into rooms (code, host_peer, mode, seed) values ('NEWAB','fighter-NEWAB','coop',2);
reset role; select code from rooms order by code;
\echo '--- 11. cleanup_stale_rooms removes dead rooms and reports how many'
update rooms set heartbeat = now() - interval '10 minutes' where code='NEWAB';
select set_config('request.jwt.claim.sub', :'B', false); set role authenticated;
select cleanup_stale_rooms() as removed;
