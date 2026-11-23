/**
 * Reusable validation and authorization helpers.
 *
 * Every validator throws a structured error that the service layer turns into
 * an HTTP 400 response. The authorization helpers use the CAP `req.auth`
 * object populated by the XSUAA middleware.
 */
'use strict';

const cds = require('@sap/cds');
const { SCOPES, SCOPE_PREFIX, STATUS } = require('./constants');

/**
 * Resolve the authenticated principal from the CAP request.
 *
 * CAP 7.x populates `req.user` (a cds.User instance carrying id, scopes,
 * roles, ...). The older passport-style `req.auth` is not set by the mock /
 * basic-auth strategies, so we prefer `req.user` and fall back to `req.auth`
 * for callers that still set it directly.
 */
function principal(req) {
    return req.user || req.auth || null;
}

/** CAP-compliant error: thrown as a 400 by default. */
class ValidationError extends Error {
    constructor(message, code = 400, target) {
        super(message);
        this.name = 'ValidationError';
        this.statusCode = code;
        if (target) this.target = target;
        Error.captureStackTrace?.(this, this.constructor);
    }
}

/** 401 unauthorized helper. */
class UnauthorizedError extends Error {
    constructor(message = 'Unauthorized') {
        super(message);
        this.name = 'UnauthorizedError';
        this.statusCode = 401;
    }
}

/** 403 forbidden helper. */
class ForbiddenError extends Error {
    constructor(message = 'Forbidden') {
        super(message);
        this.name = 'ForbiddenError';
        this.statusCode = 403;
    }
}

/** 404 not found helper. */
class NotFoundError extends Error {
    constructor(message = 'Not found') {
        super(message);
        this.name = 'NotFoundError';
        this.statusCode = 404;
    }
}

/** 409 conflict helper (duplicate / idempotency). */
class ConflictError extends Error {
    constructor(message = 'Conflict') {
        super(message);
        this.name = 'ConflictError';
        this.statusCode = 409;
    }
}

/**
 * Resolve a scope name to its fully-qualified XSUAA form by replacing the
 * `$XSAPPNAME.` prefix with the application's configured xsappname.
 */
function resolveScope(req, scope) {
    // On Cloud Foundry the xsappname is injected as the principal's xsappname
    const xsappname = principal(req)?.xsappname || '';
    return `${xsappname}.${scope}`;
}

/**
 * Return true if the caller has the given XSUAA scope.
 */
function hasScope(req, scope) {
    const auth = principal(req);
    if (!auth) return false;
    const resolved = resolveScope(req, scope);
    // req.user.checkLocalScope works on Cloud Foundry with the bare scope name;
    // fall back to a manual check against the principal's scopes for local/mock runs.
    if (typeof auth.checkLocalScope === 'function') {
        try { return auth.checkLocalScope(scope); } catch { /* fall through */ }
    }
    const scopes = auth.scopes || [];
    return scopes.includes(resolved) || scopes.includes(`${SCOPE_PREFIX}${scope}`);
}

/** Require a single scope or throw 403. */
function requireScope(req, scope) {
    if (!hasScope(req, scope)) {
        throw new ForbiddenError(`Missing required scope: ${scope}`);
    }
    return true;
}

/** Require ANY of the listed scopes. */
function requireAnyScope(req, scopes) {
    if (scopes.some((s) => hasScope(req, s))) return true;
    throw new ForbiddenError(`Missing required scope: one of ${scopes.join(', ')}`);
}

/** Return the authenticated user id (sub) or throw 401. */
function authenticatedUser(req) {
    const auth = principal(req);
    if (!auth) throw new UnauthorizedError('Authentication required');
    const id = auth.id || auth.sub || auth.email;
    if (!id) throw new UnauthorizedError('Cannot resolve authenticated user');
    return id;
}

/** Return the user's role label for audit logging. */
function userRole(req) {
    if (hasScope(req, SCOPES.ADMIN))             return 'Admin';
    if (hasScope(req, SCOPES.FINANCE_DIRECTOR))  return 'FinanceDirector';
    if (hasScope(req, SCOPES.SALES_MANAGER))     return 'SalesManager';
    if (hasScope(req, SCOPES.SALES_REP))         return 'SalesRep';
    return 'Anonymous';
}

/* ---------------- Input validators ---------------- */

function requireString(value, field) {
    if (value === undefined || value === null || String(value).trim() === '') {
        throw new ValidationError(`Field '${field}' is required`, 400, field);
    }
    return String(value).trim();
}

function requirePositiveInt(value, field) {
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) {
        throw new ValidationError(`Field '${field}' must be a positive integer`, 400, field);
    }
    return n;
}

function requireNonNegativeDecimal(value, field) {
    const n = Number(value);
    if (Number.isNaN(n) || n < 0) {
        throw new ValidationError(`Field '${field}' must be a non-negative number`, 400, field);
    }
    return n;
}

function requireArray(value, field, min = 1) {
    if (!Array.isArray(value) || value.length < min) {
        throw new ValidationError(`Field '${field}' must contain at least ${min} item(s)`, 400, field);
    }
    return value;
}

/* ---------------- Entity loaders ---------------- */

async function loadCustomer(req, customerID) {
    const { Customers } = cds.entities;
    const customer = await SELECT.one.from(Customers).where({ ID: customerID });
    if (!customer) throw new NotFoundError(`Customer not found: ${customerID}`);
    return customer;
}

async function loadProduct(req, productID) {
    const { Products } = cds.entities;
    const product = await SELECT.one.from(Products).where({ ID: productID });
    if (!product) throw new NotFoundError(`Product not found: ${productID}`);
    return product;
}

async function loadOrder(req, orderID) {
    const { SalesOrders } = cds.entities;
    const order = await SELECT.one.from(SalesOrders).where({ ID: orderID });
    if (!order) throw new NotFoundError(`Order not found: ${orderID}`);
    return order;
}

async function loadOrderWithItems(req, orderID) {
    const { SalesOrders, SalesOrderItems } = cds.entities;
    const order = await SELECT.one.from(SalesOrders).where({ ID: orderID });
    if (!order) throw new NotFoundError(`Order not found: ${orderID}`);
    // Load the child items separately rather than via a SELECT expand, which
    // keeps the query portable across the SQLite (local/test) and HANA adapters.
    const items = await SELECT.from(SalesOrderItems).where({ Order_ID: orderID });
    order.Items = items || [];
    return order;
}

/**
 * Validate that a status transition is permitted by the lifecycle.
 * @returns {boolean} true if permitted
 * @throws {ValidationError} if the transition is not allowed
 */
function assertTransition(fromStatus, toStatus) {
    const allowed = {
        [STATUS.DRAFT]:       [STATUS.PENDING_L1, STATUS.PENDING_L2, STATUS.APPROVED, STATUS.REJECTED],
        [STATUS.PENDING_L1]:  [STATUS.PENDING_L2, STATUS.APPROVED, STATUS.REJECTED],
        [STATUS.PENDING_L2]:  [STATUS.APPROVED, STATUS.REJECTED],
        [STATUS.APPROVED]:    [STATUS.SYNCED_S4, STATUS.SYNC_FAILED],
        [STATUS.REJECTED]:    [],
        [STATUS.SYNCED_S4]:   [],
        [STATUS.SYNC_FAILED]: [STATUS.SYNCED_S4],
    };
    const permitted = allowed[fromStatus] || [];
    if (!permitted.includes(toStatus)) {
        throw new ValidationError(
            `Invalid status transition: ${fromStatus} -> ${toStatus}`,
            409,
            'status'
        );
    }
    return true;
}

module.exports = {
    ValidationError,
    UnauthorizedError,
    ForbiddenError,
    NotFoundError,
    ConflictError,
    principal,
    resolveScope,
    hasScope,
    requireScope,
    requireAnyScope,
    authenticatedUser,
    userRole,
    requireString,
    requirePositiveInt,
    requireNonNegativeDecimal,
    requireArray,
    loadCustomer,
    loadProduct,
    loadOrder,
    loadOrderWithItems,
    assertTransition,
};
