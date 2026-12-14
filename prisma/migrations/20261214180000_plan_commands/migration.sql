CREATE TABLE `plan_command_blocks` (
    `plan_id` TEXT NOT NULL,
    `command` TEXT NOT NULL,
    PRIMARY KEY (`plan_id`, `command`),
    CONSTRAINT `plan_command_blocks_plan_id_fkey` FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
);
