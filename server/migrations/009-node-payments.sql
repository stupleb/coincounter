-- Where reading the node's transactions, invoices and payments carries on from, as JSON; null until its first reading.
ALTER TABLE wallets ADD COLUMN node_cursor TEXT CHECK (node_cursor IS NULL OR json_valid(node_cursor));

-- Changes in the node's balance, which its payments and channels replace as events.
DELETE FROM events WHERE kind = 'node';
