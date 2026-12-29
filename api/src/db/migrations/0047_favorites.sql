-- The items a shop puts first at its tills (Loyverse keeps 30). Per shop, like its price: every till of the shop shares them.
ALTER TABLE store_products ADD COLUMN favorite boolean NOT NULL DEFAULT false;
