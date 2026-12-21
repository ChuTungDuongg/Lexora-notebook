CREATE TABLE chat_quick_check_choices (
    conversation_id text NOT NULL,
    message_id text NOT NULL,
    block_id text NOT NULL,
    choice integer NOT NULL CHECK (choice BETWEEN 0 AND 5),
    PRIMARY KEY (message_id, block_id),
    FOREIGN KEY (message_id, conversation_id) REFERENCES chat_messages(id, conversation_id) ON DELETE CASCADE
);
