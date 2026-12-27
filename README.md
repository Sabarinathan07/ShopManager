# ShopManager

A shop backend built with NestJS, TypeORM and PostgreSQL. It tracks stock, takes orders, groups users into teams and totals sales by day, week or month.

## What it does

- **Accounts:** register, log in and log out with JWT auth. Register and login are rate limited.
- **Roles:** only shopkeepers can add, edit or clear items. Only team admins can change a team.
- **Orders and stock:** an order and its stock change are saved in one transaction with row locks, so a failed order never loses stock and simultaneous orders cannot oversell.
- **Sales totals:** a user's order total for a day, week or month.

## Run it

You need Node 20, PostgreSQL and Redis.

```bash
npm ci
cp .env.example .env   # then fill in the blanks
npm run start:dev
```

The API runs on `http://localhost:3000`, with Swagger docs at `/api`. TypeORM's `synchronize` is on, so tables are created on first start. Use migrations instead before putting real data in it.

## Test it

The tests need a throwaway PostgreSQL database, which they wipe on each run.

```bash
docker run -d --name shop-test -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=shop_test postgres:16
npm test
```

They cover stock when an order is created, grows, shrinks or switches item, plus rollback on failure and orders arriving at the same time.

## Endpoints

| Method | Path | What it does |
|---|---|---|
| POST | `/api/register`, `/api/login`, `/api/logout` | Accounts |
| GET | `/api/user`, `/api/all-users` | Current user, all users |
| GET | `/api/item`, `/api/item/:id` | List items, get one |
| POST, PUT | `/api/item`, `/api/item/:id` | Add or edit an item (shopkeeper) |
| PUT | `/api/item/delete/:id` | Set an item's stock to 0 (shopkeeper) |
| GET, POST | `/api/order` | List or create orders |
| PUT | `/api/order/:id` | Change an order's quantity or item |
| GET | `/api/order/team` | Orders from your team |
| POST | `/api/order/day`, `/week`, `/month` | Your order total for a period |
| GET, POST, PUT | `/api/team` | Teams |
