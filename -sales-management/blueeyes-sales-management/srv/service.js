/**
 * BlueEyes Sales Management - CAP service implementation.
 *
 * Wires the OData v4 SalesService (srv/service.cds) to the business logic in
 * srv/handlers (pricing, workflow, s4hana) and srv/utils (validation,
 * calculations, constants). It owns:
 *
 *   - CRUD hooks: order-number generation, defaults, line unit-price backfill.
 *   - The action handlers called by the SAPUI5 frontend:
 *       calculateOrderPreview, submitOrder, getCustomerCreditSummary,
 *       getOrderApprovalHistory, approveOrder, rejectOrder, cancelOrder,
 *       retryS4Integration, processApprovalDecision.
 *
 * The handlers read and write exclusively through the CAP persistence layer
 * (SELECT/INSERT/UPDATE/DELETE) - there is no hardcoded or dummy data here.
 */
'use strict';

const cds = require('@sap/cds');
// CAP exposes the QL builders under cds.ql (and as globals). Destructure from
// cds.ql - NOT from cds (cds.SELECT is undefined, which would break every query).
const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;

const {
    ValidationError,
    NotFoundError,
    ForbiddenError,
    loadCustomer,
    loadProduct,
    loadOrderWithItems,
    assertTransition,
    authenticatedUser,
    userRole,
} = require('./utils/validation');
const { STATUS, APPROVAL_LEVEL, DEFAULT_TAX_RATE } = require('./utils/constants');
const calc = require('./utils/calculations');
const pricing = require('./handlers/pricing');
const workflow = require('./handlers/workflow');
const s4hana = require('./handlers/s4hana');

module.exports = class SalesService extends cds.ApplicationService {
    async init() {
        const srv = this;
        const { Customers, Products, SalesOrders, SalesOrderItems,
            InventoryReservations, ApprovalHistory, IntegrationLogs } = this.entities;

        /* ----------------------------- CRUD hooks ----------------------------- */

        // Generate a human-readable order number + defaults on order creation.
        this.before('CREATE', 'SalesOrders', async (req) => {
            const o = req.data;
            if (!o.OrderNumber) o.OrderNumber = await this._nextOrderNumber(SalesOrders);
            if (!o.OrderDate) o.OrderDate = new Date().toISOString().slice(0, 10);
            if (!o.Currency) o.Currency = 'USD';
            if (!o.Status) o.Status = STATUS.DRAFT;
            o.CreatedBy = authenticatedUser(req);
            // Header amounts start at zero; submitOrder finalises them.
            o.GrossAmount = 0; o.DiscountAmount = 0; o.NetAmount = 0;
            o.TaxAmount = 0; o.TotalAmount = 0; o.CreditOverrun = 0;
            o.S4SyncRetryCount = 0;
        });

        // Backfill the line unit price from the product master when the UI
        // does not send one, and zero the computed columns until submit.
        this.before('CREATE', 'SalesOrderItems', async (req) => {
            const it = req.data;
            if (it.Product_ID && (it.UnitPrice == null || it.UnitPrice === 0)) {
                const p = await SELECT.one.from(Products).where({ ID: it.Product_ID });
                if (p) it.UnitPrice = p.BasePrice;
            }
            if (it.AppliedDiscountPct == null) it.AppliedDiscountPct = 0;
            if (it.GrossLineTotal == null) it.GrossLineTotal = 0;
            if (it.DiscountAmount == null) it.DiscountAmount = 0;
            if (it.LineTotal == null) it.LineTotal = 0;
        });

        /* ------------------------------- Actions ------------------------------- */

        this.on('calculateOrderPreview', (req) => this._calculateOrderPreview(req));
        this.on('submitOrder', (req) => this._submitOrder(req));
        this.on('getCustomerCreditSummary', (req) => this._getCustomerCreditSummary(req));
        this.on('getOrderApprovalHistory', (req) => this._getOrderApprovalHistory(req));
        this.on('approveOrder', (req) => this._decision(req, 'APPROVED'));
        this.on('rejectOrder', (req) => this._decision(req, 'REJECTED'));
        this.on('cancelOrder', (req) => this._cancelOrder(req));
        this.on('retryS4Integration', (req) => this._retryS4(req));
        this.on('processApprovalDecision', (req) => this._processApprovalDecision(req));

        return super.init();
    }

    /* ----------------------------- helpers ----------------------------- */

    /** Next sequential order number SO-YYYY-NNNNN. */
    async _nextOrderNumber(SalesOrders) {
        const year = new Date().getFullYear();
        const row = await SELECT.one.from(SalesOrders).columns('count(*) as c');
        const n = (row && row.c ? row.c : 0) + 1;
        return 'SO-' + year + '-' + String(n).padStart(5, '0');
    }

    /** Load an order together with its items, customer and product masters. */
    async _loadOrderBundle(orderID) {
        const { SalesOrders, SalesOrderItems, Customers, Products } = this.entities;
        const order = await SELECT.one.from(SalesOrders).where({ ID: orderID });
        if (!order) throw new NotFoundError('Order not found: ' + orderID);
        const items = await SELECT.from(SalesOrderItems).where({ Order_ID: orderID });
        const customer = order.Customer_ID
            ? await SELECT.one.from(Customers).where({ ID: order.Customer_ID })
            : null;
        const productIDs = items.map((i) => i.Product_ID).filter(Boolean);
        const products = productIDs.length
            ? await SELECT.from(Products).where({ ID: productIDs })
            : [];
        const productByID = {};
        products.forEach((p) => { productByID[p.ID] = p; });
        return { order, items, customer, productByID };
    }

    /** Validate a draft order's lines against product master + stock. */
    _validateOrderLines(items, productByID, customer) {
        if (!customer) throw new ValidationError('Order has no customer', 400, 'Customer_ID');
        if (customer.IsBlocked) throw new ValidationError('Customer account is blocked for new orders', 409, 'Customer_ID');
        if (!items || items.length === 0) throw new ValidationError('Add at least one product line before submitting', 400, 'Items');
        items.forEach((it, idx) => {
            const p = productByID[it.Product_ID];
            if (!p) throw new ValidationError('Product not found for line ' + (idx + 1), 400, 'Product_ID');
            if (!p.IsActive) throw new ValidationError('Product ' + p.Name + ' is not active', 409, 'Product_ID');
            const qty = Number(it.Quantity) || 0;
            if (!Number.isInteger(qty) || qty <= 0) throw new ValidationError('Quantity must be a positive integer on line ' + (idx + 1), 400, 'Quantity');
            if (qty > Number(p.StockAvailable)) {
                throw new ValidationError('Insufficient stock for ' + p.Name + ': available ' + p.StockAvailable + ', requested ' + qty, 409, 'Quantity');
            }
        });
    }

    /** Reserve stock: decrement Products.StockAvailable and create ACTIVE rows. */
    async _reserveStock(orderID, pricedLines) {
        const { Products, InventoryReservations } = this.entities;
        const now = new Date().toISOString();
        for (const line of pricedLines) {
            await UPDATE(Products)
                .set({ StockAvailable: { '-=': line.quantity } })
                .where({ ID: line.productID });
            await INSERT.into(InventoryReservations).entries({
                Order_ID: orderID,
                Product_ID: line.productID,
                QuantityReserved: line.quantity,
                ReservationStatus: 'ACTIVE',
                ReservedAt: now,
            });
        }
    }

    /** Release an order's reservations and restore stock (reject / cancel). */
    async _releaseStock(orderID) {
        const { Products, InventoryReservations } = this.entities;
        const rows = await SELECT.from(InventoryReservations)
            .where({ Order_ID: orderID, ReservationStatus: 'ACTIVE' });
        for (const r of rows) {
            await UPDATE(Products)
                .set({ StockAvailable: { '+=': r.QuantityReserved } })
                .where({ ID: r.Product_ID });
        }
        await UPDATE(InventoryReservations)
            .set({ ReservationStatus: 'RELEASED' })
            .where({ Order_ID: orderID, ReservationStatus: 'ACTIVE' });
    }

    /** Apply the credit impact (+total on submit, -total on reject/cancel). */
    async _applyCreditImpact(customerID, total, sign) {
        const { Customers } = this.entities;
        if (sign > 0) {
            await UPDATE(Customers)
                .set({ CurrentExposure: { '+=': total } })
                .where({ ID: customerID });
        } else {
            await UPDATE(Customers)
                .set({ CurrentExposure: { '-=': total } })
                .where({ ID: customerID });
        }
    }

    /** Persist the priced header + line amounts onto an existing draft order. */
    async _persistPricing(orderID, priced) {
        const { SalesOrders, SalesOrderItems } = this.entities;
        await UPDATE(SalesOrders).set({
            GrossAmount: priced.header.GrossAmount,
            DiscountAmount: priced.header.DiscountAmount,
            NetAmount: priced.header.NetAmount,
            TaxRate: priced.header.TaxRate,
            TaxAmount: priced.header.TaxAmount,
            TotalAmount: priced.header.TotalAmount,
        }).where({ ID: orderID });

        for (const line of priced.lines) {
            // Match the existing line by Product_ID (the UI creates one line per product).
            await UPDATE(SalesOrderItems).set({
                UnitPrice: line.unitPrice,
                AppliedDiscountPct: line.AppliedDiscountPct,
                GrossLineTotal: line.GrossLineTotal,
                DiscountAmount: line.DiscountAmount,
                LineTotal: line.LineTotal,
            }).where({ Order_ID: orderID, Product_ID: line.productID });
        }
    }

    /** Persist a credit-overrun + recommended level on the order header. */
    async _persistApprovalRecommendation(orderID, preview) {
        const { SalesOrders } = this.entities;
        await UPDATE(SalesOrders).set({
            CreditOverrun: preview.CreditOverrun,
            ApprovalReason: preview.ApprovalLevel + ' - ' + preview.ApprovalReason,
        }).where({ ID: orderID });
    }

    /** Record one approval-history row. */
    async _recordApproval(orderID, req, level, decision, comments) {
        const { ApprovalHistory } = this.entities;
        const user = authenticatedUser(req);
        const role = userRole(req);
        await INSERT.into(ApprovalHistory).entries({
            Order_ID: orderID,
            ApproverUser: user,
            ApproverRole: role,
            ApprovalLevel: level,
            Decision: decision,
            Comments: comments || '',
            Timestamp: new Date().toISOString(),
        });
    }

    /* --------------------------- action: preview --------------------------- */

    async _calculateOrderPreview(req) {
        const { customerID, orderDate, items } = req.data;
        if (!customerID) throw new ValidationError('customerID is required', 400, 'customerID');
        if (!Array.isArray(items) || items.length === 0) {
            throw new ValidationError('items must contain at least one line', 400, 'items');
        }
        const customer = await SELECT.one.from(this.entities.Customers).where({ ID: customerID });
        if (!customer) throw new NotFoundError('Customer not found: ' + customerID);
        if (customer.IsBlocked) throw new ValidationError('Customer account is blocked for new orders', 409);

        const productIDs = items.map((i) => i.productID).filter(Boolean);
        const products = productIDs.length
            ? await SELECT.from(this.entities.Products).where({ ID: productIDs })
            : [];
        const productByID = {};
        products.forEach((p) => { productByID[p.ID] = p; });

        // Validate stock + active status for an accurate preview.
        items.forEach((it, idx) => {
            const p = productByID[it.productID];
            if (!p) throw new ValidationError('Product not found for line ' + (idx + 1), 400, 'items');
            if (!p.IsActive) throw new ValidationError('Product ' + p.Name + ' is not active', 409);
            const qty = Number(it.quantity) || 0;
            if (!Number.isInteger(qty) || qty <= 0) throw new ValidationError('Quantity must be a positive integer on line ' + (idx + 1), 400);
            if (qty > Number(p.StockAvailable)) throw new ValidationError('Insufficient stock for ' + p.Name + ': available ' + p.StockAvailable + ', requested ' + qty, 409);
        });

        const priced = pricing.priceOrder(items, { productByID, customer });
        const total = priced.header.TotalAmount;
        const creditLimit = Number(customer.CreditLimit) || 0;
        const currentExposure = Number(customer.CurrentExposure) || 0;
        const newExposure = calc.newExposure(currentExposure, total);
        const overrun = calc.creditOverrun(newExposure, creditLimit);
        const overrunPct = calc.creditOverrunPct(newExposure, creditLimit);
        const remaining = calc.remainingCredit(creditLimit, currentExposure);
        const utilization = calc.creditUtilization(currentExposure, total, creditLimit);
        const rec = pricing.determineApprovalLevel(total, overrunPct);

        return {
            GrossAmount: priced.header.GrossAmount,
            DiscountAmount: priced.header.DiscountAmount,
            NetAmount: priced.header.NetAmount,
            TaxAmount: priced.header.TaxAmount,
            TotalAmount: priced.header.TotalAmount,
            TaxRate: priced.header.TaxRate,
            CreditLimit: creditLimit,
            CurrentExposure: currentExposure,
            NewExposure: newExposure,
            CreditUtilization: utilization,
            CreditOverrun: overrun,
            RemainingCredit: remaining,
            RecommendedApprovalLevel: rec.level,
            ApprovalReason: rec.reason,
        };
    }

    /* ---------------------------- action: submit ---------------------------- */

    async _submitOrder(req) {
        const { orderID } = req.data;
        if (!orderID) throw new ValidationError('orderID is required', 400, 'orderID');

        const { order, items, customer, productByID } = await this._loadOrderBundle(orderID);
        if (order.Status !== STATUS.DRAFT) {
            throw new ValidationError('Only draft orders can be submitted (current: ' + order.Status + ')', 409, 'Status');
        }
        this._validateOrderLines(items, productByID, customer);

        // Price the order with the authoritative product master.
        const inputLines = items.map((it) => ({
            productID: it.Product_ID,
            quantity: it.Quantity,
            unitPrice: it.UnitPrice || (productByID[it.Product_ID] && productByID[it.Product_ID].BasePrice) || 0,
        }));
        const priced = pricing.priceOrder(inputLines, { productByID, customer });
        const total = priced.header.TotalAmount;

        await this._persistPricing(orderID, priced);

        // Reserve stock + apply credit impact.
        await this._reserveStock(orderID, priced.lines);
        await this._applyCreditImpact(order.Customer_ID, total, 1);

        // Determine the approval route from total + credit overrun.
        const creditLimit = Number(customer.CreditLimit) || 0;
        const newExposure = calc.newExposure(Number(customer.CurrentExposure), total);
        const overrunPct = calc.creditOverrunPct(newExposure, creditLimit);
        const rec = pricing.determineApprovalLevel(total, overrunPct);

        await this._persistApprovalRecommendation(orderID, {
            CreditOverrun: calc.creditOverrun(newExposure, creditLimit),
            ApprovalLevel: rec.level,
            ApprovalReason: rec.reason,
        });

        let nextStatus, message;
        if (rec.level === APPROVAL_LEVEL.AUTO) {
            // Auto-approve and synchronise straight to S/4HANA.
            assertTransition(order.Status, STATUS.APPROVED);
            await UPDATE(this.entities.SalesOrders).set({ Status: STATUS.APPROVED, ApprovalReason: rec.level + ' - ' + rec.reason }).where({ ID: orderID });
            try {
                await s4hana.createS4SalesOrder(req, order, customer, priced.lines, productByID);
                message = 'Order ' + order.OrderNumber + ' auto-approved and synced to S/4HANA.';
            } catch (err) {
                // Sync failed but the order is approved; user can retry from the UI.
                message = 'Order ' + order.OrderNumber + ' auto-approved. S/4HANA sync pending: ' + err.message;
            }
        } else {
            // Route to the first human approval level (L1 always first).
            nextStatus = STATUS.PENDING_L1;
            assertTransition(order.Status, nextStatus);
            await UPDATE(this.entities.SalesOrders).set({
                Status: nextStatus,
                ApprovalReason: rec.level + ' - ' + rec.reason,
            }).where({ ID: orderID });
            // Refresh order/customer for the workflow payload (exposure now updated).
            const freshOrder = await SELECT.one.from(this.entities.SalesOrders).where({ ID: orderID });
            const freshCustomer = await SELECT.one.from(this.entities.Customers).where({ ID: order.Customer_ID });
            try {
                await workflow.triggerWorkflow(req, freshOrder, freshCustomer);
                message = 'Order ' + order.OrderNumber + ' submitted for ' + rec.level + ' approval.';
            } catch (err) {
                message = 'Order ' + order.OrderNumber + ' submitted; workflow trigger pending: ' + err.message;
            }
        }
        return { message };
    }

    /* ----------------------- action: credit summary ----------------------- */

    async _getCustomerCreditSummary(req) {
        const { customerID } = req.data;
        if (!customerID) throw new ValidationError('customerID is required', 400, 'customerID');
        const customer = await SELECT.one.from(this.entities.Customers).where({ ID: customerID });
        if (!customer) throw new NotFoundError('Customer not found: ' + customerID);

        const creditLimit = Number(customer.CreditLimit) || 0;
        const currentExposure = Number(customer.CurrentExposure) || 0;
        const remaining = calc.remainingCredit(creditLimit, currentExposure);
        const utilization = creditLimit > 0
            ? calc.round((currentExposure / creditLimit) * 100, 2)
            : 0;

        const open = await SELECT.one.from(this.entities.SalesOrders)
            .where({ Customer_ID: customerID })
            .columns('count(*) as c');
        // Open = not yet rejected or fully synced.
        const openOrders = await SELECT.from(this.entities.SalesOrders)
            .columns('ID')
            .where({ Customer_ID: customerID, Status: [STATUS.DRAFT, STATUS.PENDING_L1, STATUS.PENDING_L2, STATUS.APPROVED, STATUS.SYNC_FAILED] });

        return {
            customerName: customer.Name,
            creditLimit,
            currentExposure,
            remainingCredit: remaining,
            utilizationPct: utilization,
            riskCategory: customer.RiskCategory,
            isBlocked: !!customer.IsBlocked,
            openOrderCount: openOrders.length,
        };
    }

    /* ---------------------- action: approval history ---------------------- */

    async _getOrderApprovalHistory(req) {
        const { orderID } = req.data;
        if (!orderID) throw new ValidationError('orderID is required', 400, 'orderID');
        const rows = await SELECT.from(this.entities.ApprovalHistory)
            .where({ Order_ID: orderID })
            .orderBy('Timestamp');
        return rows.map((r) => ({
            approverUser: r.ApproverUser,
            approverRole: r.ApproverRole,
            approvalLevel: r.ApprovalLevel,
            decision: r.Decision,
            comments: r.Comments,
            timestamp: r.Timestamp,
        }));
    }

    /* ------------------- action: approve / reject decision ------------------- */

    async _decision(req, decision) {
        const { orderID, level, comments } = req.data;
        if (!orderID) throw new ValidationError('orderID is required', 400, 'orderID');
        const nLevel = Number(level) || 0;
        if (nLevel !== 1 && nLevel !== 2) throw new ValidationError('level must be 1 or 2', 400, 'level');

        const { order, items, customer, productByID } = await this._loadOrderBundle(orderID);

        if (decision === 'APPROVED') {
            // The inbox the user is acting on must match the order's current level.
            const expected = nLevel === 1 ? STATUS.PENDING_L1 : STATUS.PENDING_L2;
            if (order.Status !== expected) {
                throw new ValidationError('Order is not pending at level ' + nLevel + ' (current: ' + order.Status + ')', 409, 'Status');
            }
            assertTransition(order.Status, STATUS.APPROVED);
            await this._recordApproval(orderID, req, nLevel, 'APPROVED', comments);

            // Recompute the recommended level to know whether L2 is still required.
            const creditLimit = Number(customer.CreditLimit) || 0;
            const newExposure = calc.newExposure(Number(customer.CurrentExposure), Number(order.TotalAmount));
            const overrunPct = calc.creditOverrunPct(newExposure, creditLimit);
            const rec = pricing.determineApprovalLevel(Number(order.TotalAmount), overrunPct);

            if (nLevel === 1 && rec.level === APPROVAL_LEVEL.L2) {
                // Advance to L2.
                await UPDATE(this.entities.SalesOrders).set({ Status: STATUS.PENDING_L2 }).where({ ID: orderID });
                const freshOrder = await SELECT.one.from(this.entities.SalesOrders).where({ ID: orderID });
                try { await workflow.triggerWorkflow(req, freshOrder, customer); } catch (e) { /* logged */ }
                return { message: 'Level 1 approved by ' + userRole(req) + '. Advanced to Finance Director (L2).' };
            }

            // Final approval: APPROVED -> sync to S/4HANA.
            await UPDATE(this.entities.SalesOrders).set({ Status: STATUS.APPROVED }).where({ ID: orderID });
            try {
                const freshOrder = await SELECT.one.from(this.entities.SalesOrders).where({ ID: orderID });
                await s4hana.createS4SalesOrder(req, freshOrder, customer, items.map((it) => ({
                    productID: it.Product_ID, quantity: it.Quantity, unitPrice: it.UnitPrice,
                    AppliedDiscountPct: it.AppliedDiscountPct,
                })), productByID);
                return { message: 'Order ' + order.OrderNumber + ' approved and synced to S/4HANA.' };
            } catch (err) {
                return { message: 'Order ' + order.OrderNumber + ' approved. S/4HANA sync pending: ' + err.message };
            }
        } else {
            // REJECTED.
            assertTransition(order.Status, STATUS.REJECTED);
            await this._recordApproval(orderID, req, nLevel, 'REJECTED', comments);
            await UPDATE(this.entities.SalesOrders).set({ Status: STATUS.REJECTED }).where({ ID: orderID });
            await this._releaseStock(orderID);
            await this._applyCreditImpact(order.Customer_ID, Number(order.TotalAmount), -1);
            try { await workflow.cancelWorkflow(req, order); } catch (e) { /* logged */ }
            return { message: 'Order ' + order.OrderNumber + ' rejected by ' + userRole(req) + '.' };
        }
    }

    /* --------------------------- action: cancel --------------------------- */

    async _cancelOrder(req) {
        const { orderID, reason } = req.data;
        if (!orderID) throw new ValidationError('orderID is required', 400, 'orderID');
        const { order } = await this._loadOrderBundle(orderID);
        if (![STATUS.DRAFT, STATUS.PENDING_L1, STATUS.PENDING_L2, STATUS.APPROVED].includes(order.Status)) {
            throw new ValidationError('Order cannot be cancelled in status ' + order.Status, 409, 'Status');
        }
        assertTransition(order.Status, STATUS.REJECTED);
        await UPDATE(this.entities.SalesOrders)
            .set({ Status: STATUS.REJECTED, ApprovalReason: 'Cancelled: ' + (reason || 'no reason given') })
            .where({ ID: orderID });
        await this._recordApproval(orderID, req, 0, 'REJECTED', 'Cancelled: ' + (reason || ''));
        await this._releaseStock(orderID);
        await this._applyCreditImpact(order.Customer_ID, Number(order.TotalAmount), -1);
        try { await workflow.cancelWorkflow(req, order); } catch (e) { /* logged */ }
        return { message: 'Order ' + order.OrderNumber + ' cancelled.' };
    }

    /* --------------------- action: retry S/4HANA sync --------------------- */

    async _retryS4(req) {
        const { orderID } = req.data;
        if (!orderID) throw new ValidationError('orderID is required', 400, 'orderID');
        const { order, items, customer, productByID } = await this._loadOrderBundle(orderID);
        if (order.Status !== STATUS.SYNC_FAILED && order.Status !== STATUS.APPROVED) {
            throw new ValidationError('Retry is only available for SYNC_FAILED orders (current: ' + order.Status + ')', 409, 'Status');
        }
        try {
            await s4hana.createS4SalesOrder(req, order, customer, items.map((it) => ({
                productID: it.Product_ID, quantity: it.Quantity, unitPrice: it.UnitPrice,
                AppliedDiscountPct: it.AppliedDiscountPct,
            })), productByID);
            return { message: 'S/4HANA sync succeeded for order ' + order.OrderNumber + '.' };
        } catch (err) {
            return { message: 'S/4HANA sync still failing: ' + err.message };
        }
    }

    /* ------------------- action: workflow callback (SBPA) ------------------- */

    async _processApprovalDecision(req) {
        const { orderID, approvalLevel, decision, comments } = req.data;
        // Delegate to the normal decision path; the workflow is the caller here.
        req.data.level = Number(approvalLevel);
        req.data.comments = comments;
        if (String(decision).toUpperCase() === 'APPROVED') {
            return this._decision(req, 'APPROVED');
        }
        return this._decision(req, 'REJECTED');
    }
};
