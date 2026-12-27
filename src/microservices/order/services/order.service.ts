import {
    BadRequestException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Item } from '../../../microservices/item/entity/';
import { Order } from '../../../microservices/order/entity/';
import { User } from '../../../microservices/user/entity/';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { OrderInterface } from '../../../microservices/order/interfaces/';
import { UserInterface } from '../../../microservices/user/interfaces/';
import { ItemInterface } from '../../../microservices/item/interfaces/';
import { customRequest } from '../../../microservices/user/interfaces/';

@Injectable()
export class OrderService {
    constructor(
        @InjectRepository(Order)
        private repo: Repository<Order>,
        private dataSource: DataSource,
    ) {}

    async createOrder(body: OrderInterface, user: User) {
        // Stock and order change together: if either write fails, both roll back.
        return await this.dataSource.transaction(async (manager) => {
            const item = await this.lockItem(
                manager,
                this.toItemId(body.item),
            );
            this.takeStock(item, body.quantity);
            await manager.save(Item, item);

            const order = await manager.save(
                Order,
                manager.create(Order, {
                    customer: user,
                    item,
                    quantity: body.quantity,
                    amount: item.price * body.quantity,
                }),
            );

            return this.dbObjectToOrder(order);
        });
    }

    async updateOrder(body: OrderInterface, id: string) {
        return await this.dataSource.transaction(async (manager) => {
            // Lock only the order row. Postgres refuses to lock the
            // nullable side of the left joins. The alias is 'o' because
            // 'order' is a reserved word in FOR UPDATE OF.
            const order = await manager
                .createQueryBuilder(Order, 'o')
                .setLock('pessimistic_write', undefined, ['o'])
                .leftJoinAndSelect('o.item', 'item')
                .leftJoinAndSelect('o.customer', 'customer')
                .where('o.id = :id', { id })
                .getOne();

            if (!order) throw new NotFoundException('No such order');

            const oldItemId = order.item.id;
            const newItemId = body.item
                ? this.toItemId(body.item)
                : oldItemId;
            const newQuantity = body.quantity ?? order.quantity;

            // Always lock items in the same order, so two updates that swap
            // the same pair of items cannot deadlock.
            const items = new Map<string, Item>();
            for (const itemId of [
                ...new Set([oldItemId, newItemId]),
            ].sort()) {
                items.set(
                    itemId,
                    await this.lockItem(manager, itemId),
                );
            }

            // Give back what the order already held, then take the new amount.
            // Changing 5 to 6 therefore removes 1 from stock, not 6.
            items.get(oldItemId).quantity += order.quantity;
            this.takeStock(items.get(newItemId), newQuantity);
            await manager.save(Item, [...items.values()]);

            order.item = items.get(newItemId);
            order.quantity = newQuantity;
            order.amount = order.item.price * newQuantity;
            await manager.save(Order, order);

            return this.dbObjectToOrder(order);
        });
    }

    async getAllOrders() {
        const order = await this.repo
            .createQueryBuilder('order')
            .leftJoinAndSelect('order.item', 'item.id')
            .leftJoinAndSelect('order.customer', 'user.id')
            .getMany();
        return this.mapOrdersResponse(order);
    }

    async getOrdersByTeam(req: customRequest) {
        const team_id = req.currentUser.team_id;
        const order = await this.repo
            .createQueryBuilder('order')
            .leftJoinAndSelect('order.item', 'item')
            .leftJoinAndSelect('order.customer', 'user')
            .where('user.team_id = :team_id', { team_id: team_id })
            .getMany();
        return this.mapOrdersResponse(order);
    }

    async getAmountByDay(body: any, req: customRequest) {
        const startOfDay = new Date(body.date);
        startOfDay.setUTCHours(0, 0, 0, 0);

        const endOfDay = new Date(body.date);
        endOfDay.setUTCHours(23, 59, 59, 999);

        const orders = await this.repo
            .createQueryBuilder('order')
            .leftJoinAndSelect('order.item', 'item.id')
            .leftJoinAndSelect('order.customer', 'user.id')
            .where('order.transactionDate >= :startOfDay', {
                startOfDay,
            })
            .andWhere('order.transactionDate <= :endOfDay', {
                endOfDay,
            })

            .andWhere('order.customer = :customerId', {
                customerId: req.currentUser.id,
            })
            .getMany();

        const totalAmount = orders.reduce(
            (acc, order) => acc + order.amount,
            0,
        );
        const order = this.mapOrdersResponse(orders);
        return { totalAmount, order };
    }

    async getAmountByWeek(body: any, req: customRequest) {
        const startOfWeek = new Date(
            Date.UTC(body.year, 0, (body.week - 1) * 7 + 1),
        );
        const endOfWeek = new Date(
            Date.UTC(body.year, 0, body.week * 7, 23, 59, 59, 999),
        );

        const orders = await this.repo
            .createQueryBuilder('order')
            .leftJoinAndSelect('order.item', 'item.id')
            .leftJoinAndSelect('order.customer', 'user.id')
            .where('order.transactionDate >= :startOfWeek', {
                startOfWeek,
            })
            .andWhere('order.transactionDate <= :endOfWeek', {
                endOfWeek,
            })

            .andWhere('order.customer = :customerId', {
                customerId: req.currentUser.id,
            })
            .getMany();

        const totalAmount = orders.reduce(
            (acc, order) => acc + order.amount,
            0,
        );
        const order = this.mapOrdersResponse(orders);

        return { totalAmount, order };
    }

    async getAmountByMonth(body: any, req: customRequest) {
        const startOfMonth = new Date(
            Date.UTC(body.year, body.month - 1, 0),
        );
        const endOfMonth = new Date(
            Date.UTC(body.year, body.month, 0, 23, 59, 59, 999),
        );

        const orders = await this.repo
            .createQueryBuilder('order')
            .leftJoinAndSelect('order.item', 'item.id')
            .leftJoinAndSelect('order.customer', 'user.id')
            .where('order.transactionDate >= :startOfMonth', {
                startOfMonth,
            })
            .andWhere('order.transactionDate <= :endOfMonth', {
                endOfMonth,
            })
            .andWhere('order.customer = :customerId', {
                customerId: req.currentUser.id,
            })
            .getMany();

        const totalAmount = orders.reduce(
            (acc, order) => acc + order.amount,
            0,
        );
        const order = this.mapOrdersResponse(orders);

        return { totalAmount, order };
    }

    private toItemId(item: OrderInterface['item']): string {
        return typeof item === 'string' ? item : item.id;
    }

    private async lockItem(manager: EntityManager, id: string) {
        const item = await manager.findOne(Item, {
            where: { id },
            lock: { mode: 'pessimistic_write' },
        });
        if (!item) throw new NotFoundException('Item not found');
        return item;
    }

    private takeStock(item: Item, quantity: number) {
        if (!Number.isInteger(quantity) || quantity <= 0)
            throw new BadRequestException(
                'Quantity must be a whole number above zero',
            );
        if (quantity > item.quantity)
            throw new BadRequestException(
                'Requested quantity exceeds available stock',
            );
        item.quantity -= quantity;
    }

    private mapOrdersResponse(orders: Order[]) {
        const mappedItems = orders.map((order) =>
            this.dbObjectToOrder(order),
        );
        return mappedItems;
    }

    private dbObjectToOrder(order: Order): OrderInterface {
        const { id, quantity, amount } = order;
        const user = order.customer;
        const customer = this.dbObjectToCustomer(user);
        const itemObject = order.item;
        const item = this.dbObjectToItem(itemObject);
        return {
            id,
            quantity,
            item,
            customer,
            amount,
        };
    }

    private dbObjectToCustomer(user: User): UserInterface {
        const { id, name, email, team_id } = user;
        return <UserInterface>{ id, name, email, team_id };
    }

    private dbObjectToItem(item: Item): ItemInterface {
        const { id, name, price } = item;
        return <ItemInterface>{ id, name, price };
    }
}
