import { DataSource } from 'typeorm';
import { Item } from '../../item/entity/';
import { ItemService } from '../../item/services/item.service';
import { Team } from '../../team/entity/team.entity';
import { User } from '../../user/entity/';
import { Order } from '../entity/';
import { OrderService } from './order.service';

// These run against a real Postgres, because row locks and rollbacks are
// the point. Set TEST_DB_* to a throwaway database: it is wiped each run.
describe('OrderService stock handling', () => {
    let db: DataSource;
    let service: OrderService;
    let user: User;
    let pen: Item;
    let book: Item;

    const stockOf = async (item: Item) =>
        (await db.getRepository(Item).findOneBy({ id: item.id }))
            .quantity;

    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            host: process.env.TEST_DB_HOST || 'localhost',
            port: Number(process.env.TEST_DB_PORT || 5432),
            username: process.env.TEST_DB_USER || 'postgres',
            password: process.env.TEST_DB_PASS || 'postgres',
            database: process.env.TEST_DB_NAME || 'shop_test',
            entities: [User, Item, Order, Team],
            synchronize: true,
            dropSchema: true,
        }).initialize();
        service = new OrderService(db.getRepository(Order), db);
    });

    afterAll(async () => {
        await db?.destroy();
    });

    beforeEach(async () => {
        await db.query(
            'TRUNCATE "order", item, "user", team CASCADE',
        );
        user = await db.getRepository(User).save({
            name: 'Asha',
            email: 'asha@example.com',
            password: 'not-a-real-hash',
        });
        [pen, book] = await db.getRepository(Item).save([
            {
                name: 'Pen',
                quantity: 10,
                price: 20,
                shopkeeper: user,
            },
            {
                name: 'Book',
                quantity: 10,
                price: 100,
                shopkeeper: user,
            },
        ]);
    });

    it('takes stock when an order is created', async () => {
        const order = await service.createOrder(
            { item: pen.id, quantity: 5 },
            user,
        );
        expect(order.amount).toBe(100);
        expect(await stockOf(pen)).toBe(5);
    });

    it('takes only the difference when an order grows', async () => {
        const { id } = await service.createOrder(
            { item: pen.id, quantity: 5 },
            user,
        );
        const updated = await service.updateOrder(
            { quantity: 6 },
            id,
        );
        expect(updated.amount).toBe(120);
        expect(await stockOf(pen)).toBe(4);
    });

    it('returns stock when an order shrinks', async () => {
        const { id } = await service.createOrder(
            { item: pen.id, quantity: 5 },
            user,
        );
        await service.updateOrder({ quantity: 2 }, id);
        expect(await stockOf(pen)).toBe(8);
    });

    it('moves stock when the item changes', async () => {
        const { id } = await service.createOrder(
            { item: pen.id, quantity: 5 },
            user,
        );
        const updated = await service.updateOrder(
            { item: book.id, quantity: 3 },
            id,
        );
        expect(updated.amount).toBe(300);
        expect(await stockOf(pen)).toBe(10);
        expect(await stockOf(book)).toBe(7);
    });

    it('changes nothing when there is not enough stock', async () => {
        const { id } = await service.createOrder(
            { item: pen.id, quantity: 5 },
            user,
        );
        await expect(
            service.updateOrder({ quantity: 11 }, id),
        ).rejects.toThrow('exceeds available stock');
        expect(await stockOf(pen)).toBe(5);
    });

    it('puts stock back when saving the order fails', async () => {
        const missingUser = {
            ...user,
            id: '00000000-0000-0000-0000-000000000000',
        } as User;
        await expect(
            service.createOrder(
                { item: pen.id, quantity: 5 },
                missingUser,
            ),
        ).rejects.toThrow();
        expect(await stockOf(pen)).toBe(10);
    });

    it('does not oversell when orders arrive together', async () => {
        const results = await Promise.allSettled(
            Array.from({ length: 8 }, () =>
                service.createOrder(
                    { item: pen.id, quantity: 3 },
                    user,
                ),
            ),
        );
        const accepted = results.filter(
            (r) => r.status === 'fulfilled',
        );
        expect(accepted).toHaveLength(3);
        expect(await stockOf(pen)).toBe(1);
    });

    it('saves item edits, including a quantity of 0', async () => {
        const items = new ItemService(db.getRepository(Item));
        await items.updateItem(pen.id, { quantity: 0 } as any);
        const saved = await db
            .getRepository(Item)
            .findOneBy({ id: pen.id });
        expect(saved.quantity).toBe(0);
        expect(saved.price).toBe(20);
    });
});
