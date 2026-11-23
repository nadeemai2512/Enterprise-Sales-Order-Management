using { blueeyes.sales as sales } from '../db/schema';

/**
 * BlueEyes Sales Management - OData v4 service.
 *
 * Exposed at /odata/v4/sales (matches the SAPUI5 manifest data source URI),
 * so every binding in the frontend (Customers, Products, SalesOrders,
 * SalesOrderItems, InventoryReservations, IntegrationLogs) resolves against a
 * real, served entity set. The actions mirror the calls made by the
 * controllers (calculateOrderPreview, submitOrder, approveOrder, ...).
 */
service SalesService @(path: '/odata/v4/sales') {

    /** Master data - editable via the UI (create / update / delete). */
    entity Customers            as projection on sales.Customers;
    entity Products             as projection on sales.Products;

    /** Transactional data - created by the UI, then driven through actions. */
    entity SalesOrders          as projection on sales.SalesOrders;
    entity SalesOrderItems      as projection on sales.SalesOrderItems;

    /** System-managed audit / integration data - read-only from the UI. */
    @readonly entity InventoryReservations as projection on sales.InventoryReservations;
    @readonly entity ApprovalHistory       as projection on sales.ApprovalHistory;
    @readonly entity IntegrationLogs       as projection on sales.IntegrationLogs;

    /* ----------------------------- Actions ----------------------------- */

    /** Live pricing + credit preview while the user builds the order. */
    action calculateOrderPreview (
        customerID : UUID,
        orderDate  : Date,
        items      : array of sales.OrderItemInput
    ) returns sales.OrderPreview;

    /** Validate, price, reserve stock, route to approval / auto-approve. */
    action submitOrder (orderID : UUID) returns sales.ActionAck;

    /** Credit snapshot shown in the customer credit-summary dialog. */
    action getCustomerCreditSummary (customerID : UUID) returns sales.CustomerCreditSummary;

    /** Approval audit trail for an order (oldest first). */
    action getOrderApprovalHistory (orderID : UUID) returns array of sales.ApprovalHistoryEntry;

    /** Record an approval decision at the given level (1 = L1, 2 = L2). */
    action approveOrder (orderID : UUID, level : Integer, comments : String) returns sales.ActionAck;

    /** Record a rejection decision at the given level. */
    action rejectOrder (orderID : UUID, level : Integer, comments : String) returns sales.ActionAck;

    /** Cancel an in-flight order and release its stock reservation. */
    action cancelOrder (orderID : UUID, reason : String) returns sales.ActionAck;

    /** Retry the S/4HANA sync for a SYNC_FAILED order. */
    action retryS4Integration (orderID : UUID) returns sales.ActionAck;

    /** Workflow callback (SBPA -> CAP) recording a decision. */
    action processApprovalDecision (
        orderID            : UUID,
        workflowInstanceID : String,
        approvalLevel      : Integer,
        decision           : String,
        approverUser       : String,
        approverRole       : String,
        comments           : String
    ) returns sales.ActionAck;
}
