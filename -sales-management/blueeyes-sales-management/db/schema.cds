namespace blueeyes.sales;

using { cuid } from '@sap/cds/common';

/**
 * BlueEyes Sales Management - persisted data model.
 *
 * The SAPUI5 frontend binds directly against the entity sets and foreign-key
 * fields declared here (Customers, Products, SalesOrders, SalesOrderItems,
 * InventoryReservations, ApprovalHistory, IntegrationLogs). Every property
 * name used in the view bindings (Order_ID, Product_ID, Customer_ID,
 * TotalAmount, CreditOverrun, ...) originates from this file, so the OData
 * service the UI points at (/odata/v4/sales) actually serves real data.
 *
 * NOTE: element defaults are NOT declared with the inline `= value` syntax
 * (CAP omits such elements from the persisted table). Defaults are applied in
 * the `before CREATE` hooks in srv/service.js and via the seed CSVs instead.
 */

/* ----------------------------- Enumerations ----------------------------- */

/** Customer segmentation tier - drives the tier-bonus discount. */
type CustomerTier : String(16) enum {
    STANDARD;
    GOLD;
    PLATINUM;
}

/** Credit-risk classification assigned by finance. */
type RiskCategory : String(8) enum {
    LOW;
    MEDIUM;
    HIGH;
}

/** Full sales-order lifecycle. Mirrors srv/utils/constants.js STATUS. */
type OrderStatus : String(16) enum {
    DRAFT;
    PENDING_L1;
    PENDING_L2;
    APPROVED;
    REJECTED;
    SYNCED_S4;
    SYNC_FAILED;
}

/** Result of an outbound integration call (workflow / S/4HANA). */
type IntegrationStatus : String(10) enum {
    SUCCESS;
    FAILED;
    RETRYING;
}

/** Lifecycle of a stock reservation tied to an order. */
type ReservationStatus : String(10) enum {
    ACTIVE;
    RELEASED;
}

/** Outcome recorded against an approval step. */
type ApprovalDecision : String(10) enum {
    APPROVED;
    REJECTED;
}

/* ------------------------------- Entities -------------------------------- */

/** Business partners that place sales orders. */
entity Customers : cuid {
    Name            : String(120)          @title: 'Customer Name';
    CustomerTier    : CustomerTier         @title: 'Customer Tier';
    RiskCategory    : RiskCategory         @title: 'Risk Category';
    CreditLimit     : Decimal(15, 2)       @title: 'Credit Limit';
    CurrentExposure : Decimal(15, 2)       @title: 'Current Exposure';
    S4CustomerID    : String(10)           @title: 'S/4HANA Business Partner';
    IsBlocked       : Boolean              @title: 'Blocked';
    Email           : String(120);
    Phone           : String(40);
    City            : String(60);
    Country         : String(2);
    Orders          : Composition of many SalesOrders on Orders.Customer = $self;
}

/** Sellable products with pricing and inventory attributes. */
entity Products : cuid {
    ProductCode         : String(20)       @title: 'Product Code';
    Name                : String(160)      @title: 'Product Name';
    Description         : String(500);
    BasePrice           : Decimal(15, 2)   @title: 'Base Price';
    Currency            : String(3);
    UoM                 : String(3);
    StockAvailable      : Integer          @title: 'Available Stock';
    LowStockThreshold   : Integer          @title: 'Low Stock Threshold';
    MaxDiscountAllowed  : Decimal(5, 2)    @title: 'Max Discount %';
    IsActive            : Boolean          @title: 'Active';
    Items               : Composition of many SalesOrderItems on Items.Product = $self;
}

/** Sales-order header. Header amounts are (re)computed server-side. */
entity SalesOrders : cuid {
    OrderNumber         : String(16)       @title: 'Order Number';
    OrderDate           : Date             @title: 'Order Date';
    Currency            : String(3);
    Customer            : Association to Customers @title: 'Customer';
    Status              : OrderStatus;
    GrossAmount         : Decimal(15, 2);
    DiscountAmount      : Decimal(15, 2);
    NetAmount           : Decimal(15, 2);
    TaxRate             : Decimal(5, 2);
    TaxAmount           : Decimal(15, 2);
    TotalAmount         : Decimal(15, 2);
    CreditOverrun       : Decimal(15, 2);
    ApprovalReason      : String(240);
    S4SalesOrderNumber  : String(10);
    S4SyncRetryCount    : Integer;
    WorkflowInstanceID  : String(64);
    CreatedBy           : String(80);
    Items               : Composition of many SalesOrderItems on Items.Order = $self;
    Reservations        : Composition of many InventoryReservations on Reservations.Order = $self;
    Approvals           : Composition of many ApprovalHistory on Approvals.Order = $self;
    IntegrationLogs     : Composition of many IntegrationLogs on IntegrationLogs.Order = $self;
}

/** One order line: a product, a quantity and the server-computed pricing. */
entity SalesOrderItems : cuid {
    Order              : Association to SalesOrders;
    Product            : Association to Products;
    Quantity           : Integer;
    UnitPrice          : Decimal(15, 2);
    AppliedDiscountPct : Decimal(5, 2);
    GrossLineTotal     : Decimal(15, 2);
    DiscountAmount     : Decimal(15, 2);
    LineTotal          : Decimal(15, 2);
}

/** Stock reserved against an order until it is synced / cancelled. */
entity InventoryReservations : cuid {
    Order              : Association to SalesOrders;
    Product            : Association to Products;
    QuantityReserved   : Integer;
    ReservationStatus  : ReservationStatus;
    ReservedAt         : DateTime;
}

/** Audit trail of every approval / rejection decision. */
entity ApprovalHistory : cuid {
    Order          : Association to SalesOrders;
    ApproverUser   : String(80);
    ApproverRole   : String(40);
    ApprovalLevel  : Integer;
    Decision       : ApprovalDecision;
    Comments       : String(500);
    Timestamp      : DateTime;
}

/** Outbound integration call log (SBPA workflow + S/4HANA). */
entity IntegrationLogs : cuid {
    Order             : Association to SalesOrders;
    IntegrationType  : String(40);
    RequestPayload   : String(4000);
    ResponsePayload  : String(4000);
    HTTPStatus       : Integer;
    IntegrationStatus: IntegrationStatus;
    ErrorMessage     : String(1000);
    CreatedAt        : DateTime;
}

/* ----------------------- Action parameter / return types ---------------------- */

/** A single line passed into the live pricing preview action. */
type OrderItemInput {
    productID : UUID;
    quantity  : Integer;
    unitPrice : Decimal(15, 2);
}

/** Result of calculateOrderPreview - drives the live pricing panel in the UI. */
type OrderPreview {
    GrossAmount              : Decimal(15, 2);
    DiscountAmount           : Decimal(15, 2);
    NetAmount                : Decimal(15, 2);
    TaxAmount                : Decimal(15, 2);
    TotalAmount              : Decimal(15, 2);
    TaxRate                  : Decimal(5, 2);
    CreditLimit              : Decimal(15, 2);
    CurrentExposure          : Decimal(15, 2);
    NewExposure              : Decimal(15, 2);
    CreditUtilization        : Decimal(5, 2);
    CreditOverrun            : Decimal(15, 2);
    RemainingCredit          : Decimal(15, 2);
    RecommendedApprovalLevel : String(4);
    ApprovalReason           : String(240);
}

/** Result of getCustomerCreditSummary - drives the credit-summary fragment. */
type CustomerCreditSummary {
    customerName     : String(120);
    creditLimit      : Decimal(15, 2);
    currentExposure  : Decimal(15, 2);
    remainingCredit  : Decimal(15, 2);
    utilizationPct   : Decimal(5, 2);
    riskCategory     : RiskCategory;
    isBlocked        : Boolean;
    openOrderCount   : Integer;
}

/** One row returned by getOrderApprovalHistory. */
type ApprovalHistoryEntry {
    approverUser  : String(80);
    approverRole  : String(40);
    approvalLevel : Integer;
    decision      : ApprovalDecision;
    comments      : String(500);
    timestamp     : DateTime;
}

/** Generic acknowledgement returned by mutating actions. */
type ActionAck {
    message : String(240);
}
