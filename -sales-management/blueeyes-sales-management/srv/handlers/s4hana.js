/**
 * SAP S/4HANA sales-order integration.
 *
 * Uses API_SALES_ORDER_SRV via the BTP Destination service. Maps the approved
 * BlueEyes order to the S/4HANA A_SalesOrder entity, posts it, and persists
 * the returned S/4HANA sales-order number.
 *
 * Idempotency: if the order already has an S4SalesOrderNumber we return it
 * instead of re-posting (protects against duplicate callbacks / retries).
 *
 * Failure handling: a failed post keeps the order APPROVED/SYNC_FAILED with a
 * retry counter; stock is NOT deducted again and exposure is NOT increased
 * again - both were applied at final approval time.
 */
'use strict';

const cds = require('@sap/cds');
const { INTEGRATION, STATUS } = require('../utils/constants');
const { ValidationError } = require('../utils/validation');

// NOTE: cds.entities is only populated after the service model is loaded, so
// the entity references are resolved lazily inside each function below rather
// than at module-eval time (where they would be undefined).

/**
 * Map a BlueEyes order to the S/4HANA A_SalesOrder deep-create payload.
 */
function mapToS4Payload(order, customer, items, productsById) {
    const orderDate = order.OrderDate instanceof Date
        ? order.OrderDate.toISOString().slice(0, 10)
        : String(order.OrderDate);

    return {
        SalesOrderType: 'OR',
        SalesOrganization: '1000',
        DistributionChannel: '10',
        OrganizationDivision: '00',
        SoldToParty: customer.S4CustomerID || customer.ID, // map to S/4HANA business partner
        PurchaseOrderByCustomer: order.OrderNumber,
        RequestedDeliveryDate: orderDate,
        SalesOrderDate: orderDate,
        TransactionCurrency: order.Currency,
        to_Item: items.map((item, idx) => {
            const product = productsById[item.Product_ID];
            return {
                SalesOrderItem: String((idx + 1) * 10).padStart(6, '0'),
                Material: product?.ProductCode || '',
                RequestedQuantity: String(item.Quantity),
                RequestedQuantityUnit: 'EA',
                ItemGrossWeight: '0.000',
                ItemNetWeight: '0.000',
                TransactionCurrency: order.Currency,
                // S/4HANA pricing conditions: net price + discount condition.
                PricingDate: orderDate,
                to_PricingElement: [
                    {
                        PricingProcedureStep: '100',
                        PricingProcedureCounter: '1',
                        ConditionType: 'PR00',
                        ConditionRateValue: String(item.UnitPrice),
                        ConditionCurrency: order.Currency,
                    },
                    {
                        PricingProcedureStep: '200',
                        PricingProcedureCounter: '1',
                        ConditionType: 'RA01',
                        ConditionRateValue: String(item.AppliedDiscountPct),
                        ConditionCurrency: order.Currency,
                    },
                ],
            };
        }),
    };
}

async function resolveDestination(name) {
    const destinations = cds.env.requires?.destinations;
    if (destinations && typeof destinations.getDestination === 'function') {
        const dest = await destinations.getDestination(name);
        if (dest) return dest;
    }
    return null;
}

/**
 * Create the S/4HANA sales order for an approved BlueEyes order.
 *
 * @returns {Promise<{s4SalesOrderNumber:string, status:string}>}
 */
async function createS4SalesOrder(req, order, customer, items, productsById) {
    const { IntegrationLogs, SalesOrders } = cds.entities;
    // Idempotency: do not re-create if we already have an S/4HANA number.
    if (order.S4SalesOrderNumber) {
        return { s4SalesOrderNumber: order.S4SalesOrderNumber, status: STATUS.SYNCED_S4 };
    }

    const payload = mapToS4Payload(order, customer, items, productsById);

    if (INTEGRATION.USE_MOCK_ADAPTERS) {
        // Deterministic mock: derive a sales-order number from the BlueEyes number.
        const mockS4Number = String(100000 + Math.abs(hash(order.OrderNumber)) % 900000);
        await logIntegration(req, order.ID, 'S4HANA_CREATE', payload,
            { SalesOrder: mockS4Number }, 201, 'SUCCESS', '');
        await UPDATE(SalesOrders)
            .set({ S4SalesOrderNumber: mockS4Number, Status: STATUS.SYNCED_S4 })
            .where({ ID: order.ID });
        return { s4SalesOrderNumber: mockS4Number, status: STATUS.SYNCED_S4 };
    }

    const destination = await resolveDestination(INTEGRATION.S4_DESTINATION);
    if (!destination) {
        const msg = `S/4HANA destination '${INTEGRATION.S4_DESTINATION}' not configured. ` +
            `Set USE_MOCK_ADAPTERS=true for local development.`;
        await markFailed(req, order.ID, payload, null, 0, msg, 0);
        throw new ValidationError(msg, 500);
    }

    const axios = require('axios');
    try {
        const resp = await axios.post(
            `${destination.URL}/A_SalesOrder`,
            payload,
            {
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: destination.authorization,
                    'X-CSRF-Token': 'Fetch',
                },
                params: { $expand: 'to_Item' },
                timeout: 30000,
            }
        );
        const s4Number = resp.data?.SalesOrder;
        if (!s4Number) {
            throw new Error('S/4HANA response missing SalesOrder number');
        }
        await logIntegration(req, order.ID, 'S4HANA_CREATE', payload,
            resp.data, resp.status, 'SUCCESS', '');
        await UPDATE(SalesOrders)
            .set({ S4SalesOrderNumber: s4Number, Status: STATUS.SYNCED_S4 })
            .where({ ID: order.ID });
        return { s4SalesOrderNumber: s4Number, status: STATUS.SYNCED_S4 };
    } catch (err) {
        const msg = err.response?.data?.error?.message || err.message;
        const httpStatus = err.response?.status || 0;
        const retryCount = (Number(order.S4SyncRetryCount) || 0) + 1;
        await markFailed(req, order.ID, payload, err.response?.data, httpStatus, msg, retryCount);
        throw new ValidationError(`S/4HANA integration failed: ${msg}`, 502);
    }
}

/** Persist a SYNC_FAILED outcome with the retry counter. */
async function markFailed(req, orderID, payload, response, httpStatus, error, retryCount) {
    const { IntegrationLogs, SalesOrders } = cds.entities;
    await logIntegration(req, orderID, 'S4HANA_RETRY', payload, response, httpStatus, 'FAILED', error);
    await UPDATE(SalesOrders)
        .set({
            Status: STATUS.SYNC_FAILED,
            S4SyncRetryCount: retryCount,
        })
        .where({ ID: orderID });
}

/** Simple deterministic hash for mock number generation. */
function hash(str) {
    let h = 0;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
        h = (h << 5) - h + s.charCodeAt(i);
        h |= 0;
    }
    return h;
}

async function logIntegration(req, orderID, type, payload, response, httpStatus, status, error) {
    const { IntegrationLogs } = cds.entities;
    await INSERT.into(IntegrationLogs).entries({
        Order_ID: orderID,
        IntegrationType: type,
        RequestPayload: JSON.stringify(payload),
        ResponsePayload: response ? JSON.stringify(response) : '',
        HTTPStatus: httpStatus,
        IntegrationStatus: status,
        ErrorMessage: error || '',
        CreatedAt: new Date().toISOString(),
    });
}

module.exports = {
    mapToS4Payload,
    createS4SalesOrder,
    markFailed,
};
