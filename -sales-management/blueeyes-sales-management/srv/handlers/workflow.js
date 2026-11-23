/**
 * SAP Build Process Automation (SBPA) workflow client.
 *
 * Responsibilities:
 *   - Trigger a workflow instance for orders requiring approval.
 *   - Persist the returned WorkflowInstanceID on the order.
 *   - Provide a mock adapter for local development (USE_MOCK_ADAPTERS).
 *
 * Production calls go through the BTP Destination service (no hardcoded URLs
 * or credentials). The mock adapter returns a deterministic instance id so
 * the lifecycle can be exercised end-to-end locally.
 */
'use strict';

const cds = require('@sap/cds');
const { INTEGRATION } = require('../utils/constants');
const { ValidationError } = require('../utils/validation');

// NOTE: cds.entities is only populated after the service model is loaded, so
// the entity references are resolved lazily inside each function below rather
// than at module-eval time (where they would be undefined).

/**
 * Build the SBPA trigger payload per the spec.
 */
function buildTriggerPayload(order, customer) {
    return {
        definitionId: INTEGRATION.SBPA_DEFINITION,
        context: {
            orderId: order.ID,
            orderNumber: order.OrderNumber,
            customerName: customer?.Name || '',
            customerTier: customer?.CustomerTier || 'STANDARD',
            riskCategory: customer?.RiskCategory || 'LOW',
            totalAmount: Number(order.TotalAmount),
            currency: order.Currency,
            creditLimit: Number(customer?.CreditLimit || 0),
            currentExposure: Number(customer?.CurrentExposure || 0),
            newExposure: Number(customer?.CurrentExposure || 0) + Number(order.TotalAmount),
            creditOverrun: Number(order.CreditOverrun || 0),
            approvalLevel: order.Status === 'PENDING_L2' ? 'L2' : 'L1',
        },
    };
}

/** Write an IntegrationLogs row for a workflow attempt. */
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

/** Resolve the BTP Destination via the CAP `cds.env` destinations API. */
async function resolveDestination(name) {
    // In production, the destination service is bound and CAP exposes it via
    // cds.env.requires. We attempt to read the destination; if unavailable we
    // fall back to the mock adapter rather than hardcoding a URL.
    const destinations = cds.env.requires?.destinations;
    if (destinations && typeof destinations.getDestination === 'function') {
        const dest = await destinations.getDestination(name);
        if (dest) return dest;
    }
    return null;
}

/** Mock trigger: returns a deterministic instance id. */
async function mockTrigger(order) {
    return {
        id: `wf-mock-${order.ID}-${Date.now()}`,
        status: 'RUNNING',
        definitionId: INTEGRATION.SBPA_DEFINITION,
    };
}

/**
 * Trigger a workflow instance for the order and persist the instance id.
 *
 * @returns {Promise<string>} the WorkflowInstanceID
 */
async function triggerWorkflow(req, order, customer) {
    const { IntegrationLogs, SalesOrders } = cds.entities;
    const payload = buildTriggerPayload(order, customer);

    if (INTEGRATION.USE_MOCK_ADAPTERS) {
        const resp = await mockTrigger(order);
        await logIntegration(req, order.ID, 'WORKFLOW_TRIGGER', payload, resp, 201, 'SUCCESS', '');
        await UPDATE(SalesOrders)
            .set({ WorkflowInstanceID: resp.id })
            .where({ ID: order.ID });
        return resp.id;
    }

    const destination = await resolveDestination(INTEGRATION.SBPA_DESTINATION);
    if (!destination) {
        const msg = `SBPA destination '${INTEGRATION.SBPA_DESTINATION}' not configured. ` +
            `Set USE_MOCK_ADAPTERS=true for local development.`;
        await logIntegration(req, order.ID, 'WORKFLOW_TRIGGER', payload, null, 0, 'FAILED', msg);
        throw new ValidationError(msg, 500);
    }

    // Production HTTP call to the SBPA workflow REST API.
    const axios = require('axios');
    try {
        const resp = await axios.post(
            `${destination.URL}${INTEGRATION.SBPA_PATH || ''}`,
            payload,
            {
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: destination.authorization, // populated by destination lookup
                },
                timeout: 15000,
            }
        );
        const instanceId = resp.data?.id || resp.data?.workflowInstanceId;
        await logIntegration(req, order.ID, 'WORKFLOW_TRIGGER', payload, resp.data, resp.status, 'SUCCESS', '');
        await UPDATE(SalesOrders)
            .set({ WorkflowInstanceID: instanceId })
            .where({ ID: order.ID });
        return instanceId;
    } catch (err) {
        const msg = err.response?.data?.error?.message || err.message;
        await logIntegration(req, order.ID, 'WORKFLOW_TRIGGER', payload,
            err.response?.data, err.response?.status || 0, 'FAILED', msg);
        throw new ValidationError(`Workflow trigger failed: ${msg}`, 502);
    }
}

/**
 * Cancel an SBPA workflow instance (on order rejection / cancellation).
 */
async function cancelWorkflow(req, order) {
    if (!order.WorkflowInstanceID) return null;

    if (INTEGRATION.USE_MOCK_ADAPTERS) {
        return { id: order.WorkflowInstanceID, status: 'CANCELED' };
    }

    const destination = await resolveDestination(INTEGRATION.SBPA_DESTINATION);
    if (!destination) return null;

    const axios = require('axios');
    try {
        const resp = await axios.patch(
            `${destination.URL}/${order.WorkflowInstanceID}`,
            { status: 'CANCELED' },
            {
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: destination.authorization,
                },
                timeout: 15000,
            }
        );
        await logIntegration(req, order.ID, 'WORKFLOW_CALLBACK',
            { action: 'cancel', id: order.WorkflowInstanceID },
            resp.data, resp.status, 'SUCCESS', '');
        return resp.data;
    } catch (err) {
        const msg = err.response?.data?.error?.message || err.message;
        await logIntegration(req, order.ID, 'WORKFLOW_CALLBACK',
            { action: 'cancel', id: order.WorkflowInstanceID },
            err.response?.data, err.response?.status || 0, 'FAILED', msg);
        // Non-fatal: order is already rejected locally.
        return null;
    }
}

module.exports = {
    buildTriggerPayload,
    triggerWorkflow,
    cancelWorkflow,
    mockTrigger,
};
