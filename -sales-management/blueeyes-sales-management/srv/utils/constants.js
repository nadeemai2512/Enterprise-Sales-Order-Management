/**
 * Centralized constants for the BlueEyes Sales Management service.
 *
 * Thresholds and rates are kept here so they can be tuned in one place
 * (or overridden by environment variables) without touching business logic.
 */
'use strict';

/** Approval thresholds (in the order currency). */
const APPROVAL = Object.freeze({
    AUTO_MAX_AMOUNT: Number(process.env.AUTO_APPROVAL_MAX_AMOUNT || 10000),
    L1_MAX_AMOUNT:   Number(process.env.L1_APPROVAL_MAX_AMOUNT || 50000),
    CREDIT_OVERRUN_L1_PCT: Number(process.env.CREDIT_OVERRUN_L1_PCT || 10),   // up to 10% => L1
    CREDIT_OVERRUN_L2_PCT: Number(process.env.CREDIT_OVERRUN_L2_PCT || 10),   // above 10% => L2
});

/** Default tax (GST) rate in percent. */
const DEFAULT_TAX_RATE = Number(process.env.DEFAULT_TAX_RATE || 18);

/** Recommended approval level labels returned to the UI. */
const APPROVAL_LEVEL = Object.freeze({
    AUTO: 'AUTO',
    L1:   'L1',
    L2:   'L2',
});

/** Numeric approval-level constants used internally. */
const LEVEL = Object.freeze({
    NONE: 0,
    L1:   1,
    L2:   2,
});

/** Order-status enum values mirrored from the CDS enum. */
const STATUS = Object.freeze({
    DRAFT:       'DRAFT',
    PENDING_L1:  'PENDING_L1',
    PENDING_L2:  'PENDING_L2',
    APPROVED:    'APPROVED',
    REJECTED:    'REJECTED',
    SYNCED_S4:   'SYNCED_S4',
    SYNC_FAILED: 'SYNC_FAILED',
});

/** XSUAA scope names - resolved against the XSAPPNAME placeholder at runtime. */
const SCOPE_PREFIX = '$XSAPPNAME.';
const SCOPES = Object.freeze({
    SALES_REP:         'SalesRep',
    SALES_MANAGER:     'SalesManager',
    FINANCE_DIRECTOR:  'FinanceDirector',
    ADMIN:             'Admin',
    WORKFLOW_CALLBACK: 'WorkflowCallback',
});

/** Integration / workflow configuration keys. */
const INTEGRATION = Object.freeze({
    USE_MOCK_ADAPTERS: process.env.USE_MOCK_ADAPTERS !== 'false',
    SBPA_DESTINATION:  process.env.SBPA_DESTINATION  || 'SBPA_WORKFLOW',
    SBPA_DEFINITION:   process.env.SBPA_WORKFLOW_DEFINITION_ID || 'blueeyes.sales.order.approval',
    S4_DESTINATION:    process.env.S4HANA_DESTINATION || 'S4HANA_SALES_ORDER',
    S4_RETRY_LIMIT:    Number(process.env.S4_RETRY_LIMIT || 5),
});

/** Decimal precision used for monetary rounding. */
const MONEY = Object.freeze({
    SCALE: 2,
    QUANTUM: 0.01,
});

/** Numeric precision for percentage fields. */
const PERCENT = Object.freeze({
    SCALE: 2,
});

/** Volume-discount ladder (qty threshold => percent). Ordered high to low. */
const VOLUME_DISCOUNT_LADDER = Object.freeze([
    { minQty: 100, pct: 10 },
    { minQty: 50,  pct: 5 },
    { minQty: 0,   pct: 0 },
]);

/** Customer-tier bonus percentage. */
const TIER_BONUS = Object.freeze({
    STANDARD: 0,
    GOLD:     2,
    PLATINUM: 5,
});

module.exports = {
    APPROVAL,
    DEFAULT_TAX_RATE,
    APPROVAL_LEVEL,
    LEVEL,
    STATUS,
    SCOPES,
    SCOPE_PREFIX,
    INTEGRATION,
    MONEY,
    PERCENT,
    VOLUME_DISCOUNT_LADDER,
    TIER_BONUS,
};
