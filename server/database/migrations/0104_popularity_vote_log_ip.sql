ALTER TABLE `competition_popularity_vote_logs` ADD COLUMN `ip` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `competition_popularity_vote_logs`
SET `ip` = COALESCE((
	SELECT v.`ip` FROM `competition_popularity_visits` v
	WHERE v.`event_id` = `competition_popularity_vote_logs`.`event_id`
	  AND v.`ip_hash` = `competition_popularity_vote_logs`.`ip_hash`
	  AND v.`ip` <> ''
	ORDER BY v.`created_at` DESC LIMIT 1
), '')
WHERE `ip` = '' AND `ip_hash` IS NOT NULL;
