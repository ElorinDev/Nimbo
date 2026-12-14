CREATE TABLE `plan_command_blocks` (
    `plan_id` VARCHAR(191) NOT NULL,
    `command` VARCHAR(191) NOT NULL,
    PRIMARY KEY (`plan_id`, `command`),
    CONSTRAINT `plan_command_blocks_plan_id_fkey` FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
