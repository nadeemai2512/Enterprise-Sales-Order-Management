sap.ui.define([
    "sap/ui/model/json/JSONModel",
    "sap/ui/Device",
    "sap/base/i18n/ResourceBundle"
], function (JSONModel, Device, ResourceBundle) {
    "use strict";

    return {

        /** Device model for responsive behaviour. */
        createDeviceModel: function () {
            var oModel = new JSONModel(Device);
            oModel.setDefaultBindingMode("OneWay");
            return oModel;
        },

        /**
         * View-state model for the sales-order creation screen.
         * Holds the in-progress order header and an array of line items that
         * the user builds up before calling calculateOrderPreview.
         */
        createViewStateModel: function () {
            var oModel = new JSONModel({
                order: {
                    CustomerID: "",
                    OrderDate: new Date(),
                    Currency: "USD",
                    items: []
                },
                preview: {
                    GrossAmount: 0,
                    DiscountAmount: 0,
                    NetAmount: 0,
                    TaxAmount: 0,
                    TotalAmount: 0,
                    CreditLimit: 0,
                    CurrentExposure: 0,
                    NewExposure: 0,
                    CreditUtilization: 0,
                    CreditOverrun: 0,
                    RemainingCredit: 0,
                    RecommendedApprovalLevel: "",
                    ApprovalReason: ""
                },
                customer: null,
                submitEnabled: false,
                busy: false
            });
            oModel.setDefaultBindingMode("TwoWay");
            return oModel;
        },

        /** KPI model populated by the dashboard controller from backend data. */
        createKpiModel: function () {
            return new JSONModel({
                totalOrders: 0,
                draftOrders: 0,
                pendingL1: 0,
                pendingL2: 0,
                approvedOrders: 0,
                rejectedOrders: 0,
                syncedOrders: 0,
                syncFailed: 0,
                totalSalesAmount: 0,
                totalCustomers: 0,
                busy: false
            });
        },

        /**
         * User model - decodes the JWT forwarded by the approuter to extract
         * the XSUAA scopes. Used only to drive UI visibility; the backend
         * enforces the actual authorization.
         *
         * Fix: when no approuter JWT is present (local development, where CAP
         * serves the UI directly), the previous implementation silently left
         * every role `false`, hiding all navigation entries and admin buttons.
         * We now fall back to the local-development role set so the app is
         * fully explorable; the backend remains the security boundary.
         */
        createUserModel: function () {
            var oModel = new JSONModel({
                id: "",
                name: "",
                isMock: false,
                roles: {
                    SalesRep: false,
                    SalesManager: false,
                    FinanceDirector: false,
                    Admin: false
                }
            });
            var sJwt = this._readAppRouterJwt();
            if (sJwt) {
                try {
                    var oPayload = this._decodeJwt(sJwt);
                    var aScopes = oPayload.scope || [];
                    oModel.setProperty("/id", oPayload.sub || oPayload.email || "");
                    oModel.setProperty("/name", oPayload.given_name || oPayload.name || oPayload.email || "");
                    oModel.setProperty("/roles/SalesRep",        aScopes.some(function (s) { return s.indexOf("SalesRep") > -1; }));
                    oModel.setProperty("/roles/SalesManager",    aScopes.some(function (s) { return s.indexOf("SalesManager") > -1; }));
                    oModel.setProperty("/roles/FinanceDirector", aScopes.some(function (s) { return s.indexOf("FinanceDirector") > -1; }));
                    oModel.setProperty("/roles/Admin",           aScopes.some(function (s) { return s.indexOf("Admin") > -1; }));
                    return oModel;
                } catch (e) {
                    // fall through to the local-development role set
                }
            }
            // Local development (no approuter in front): enable all roles so
            // every screen is reachable. Authorization is enforced by CAP.
            oModel.setProperty("/id", "local-dev");
            oModel.setProperty("/name", "Local Developer");
            oModel.setProperty("/isMock", true);
            oModel.setProperty("/roles/SalesRep", true);
            oModel.setProperty("/roles/SalesManager", true);
            oModel.setProperty("/roles/FinanceDirector", true);
            oModel.setProperty("/roles/Admin", true);
            return oModel;
        },

        /** Read the approuter-injected JWT from session storage (if present). */
        _readAppRouterJwt: function () {
            try {
                if (window.sessionStorage && window.sessionStorage.getItem("xsapp jwt")) {
                    return window.sessionStorage.getItem("xsapp jwt");
                }
            } catch (e) { /* private mode etc. */ }
            return null;
        },

        /** Decode the payload segment of a JWT (no signature verification on the client). */
        _decodeJwt: function (sJwt) {
            var aParts = sJwt.split(".");
            if (aParts.length < 2) return {};
            var sPayload = aParts[1].replace(/-/g, "+").replace(/_/g, "/");
            var sJson = decodeURIComponent(
                atob(sPayload).split("").map(function (c) {
                    return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
                }).join("")
            );
            return JSON.parse(sJson);
        }
    };
});
