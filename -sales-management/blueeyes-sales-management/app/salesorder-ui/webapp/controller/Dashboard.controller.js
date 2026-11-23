sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Controller, JSONModel, MessageBox, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Dashboard", {

        onInit: function () {
            this._kpiModel = this.getOwnerComponent().getModel("kpi");
            this.getView().setModel(this._kpiModel, "kpi");
            this.getOwnerComponent().getRouter().getRoute("dashboard")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refreshKpis();
        },

        /**
         * Aggregate the KPIs from the SalesOrders + Customers entities (read
         * live from the CAP backend via OData v4 list bindings) and feed the
         * chart models. No data is hardcoded - every figure comes from the
         * backend response.
         */
        _refreshKpis: function () {
            var oModel = this.getOwnerComponent().getODataModel();
            var that = this;
            this._kpiModel.setProperty("/busy", true);

            var pOrders = oModel.bindList("/SalesOrders").requestContexts(0, 1000);
            var pCustomers = oModel.bindList("/Customers").requestContexts(0, 500);
            Promise.all([pOrders, pCustomers]).then(function (aResult) {
                var aOrders = aResult[0].map(function (oCtx) { return oCtx.getObject(); });
                var mCustomerName = {};
                aResult[1].forEach(function (oCtx) {
                    var o = oCtx.getObject();
                    mCustomerName[o.ID] = o.Name;
                });
                aOrders.forEach(function (o) {
                    o.CustomerName = mCustomerName[o.Customer_ID] || o.Customer_ID || "";
                });

                var aSales = aOrders.filter(function (o) {
                    return o.Status === "SYNCED_S4" || o.Status === "APPROVED";
                });
                that._kpiModel.setProperty("/", {
                    totalOrders: aOrders.length,
                    draftOrders: aOrders.filter(function (o) { return o.Status === "DRAFT"; }).length,
                    pendingL1: aOrders.filter(function (o) { return o.Status === "PENDING_L1"; }).length,
                    pendingL2: aOrders.filter(function (o) { return o.Status === "PENDING_L2"; }).length,
                    approvedOrders: aOrders.filter(function (o) { return o.Status === "APPROVED"; }).length,
                    rejectedOrders: aOrders.filter(function (o) { return o.Status === "REJECTED"; }).length,
                    syncedOrders: aOrders.filter(function (o) { return o.Status === "SYNCED_S4"; }).length,
                    syncFailed: aOrders.filter(function (o) { return o.Status === "SYNC_FAILED"; }).length,
                    totalSalesAmount: aSales.reduce(function (s, o) { return s + (Number(o.TotalAmount) || 0); }, 0),
                    currency: (aSales[0] && aSales[0].Currency) || "USD",
                    busy: false
                });
                that._buildStatusChart(aOrders);
                that._buildRiskChartFromContexts(aResult[1]);
                that._buildRecentOrders(aOrders);
            }).catch(function (oErr) {
                that._kpiModel.setProperty("/busy", false);
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("common.loadFailed"));
            });
        },

        _buildRiskChartFromContexts: function (aCtx) {
            var mCounts = { LOW: 0, MEDIUM: 0, HIGH: 0 };
            aCtx.forEach(function (oCtx) {
                var o = oCtx.getObject();
                if (mCounts[o.RiskCategory] !== undefined) { mCounts[o.RiskCategory] += 1; }
            });
            var aData = Object.keys(mCounts).map(function (k) { return { risk: k, count: mCounts[k] }; });
            this.getView().setModel(new JSONModel({ items: aData }), "riskChart");
        },

        _buildStatusChart: function (aOrders) {
            var mCounts = { DRAFT: 0, PENDING_L1: 0, PENDING_L2: 0, APPROVED: 0, REJECTED: 0, SYNCED_S4: 0, SYNC_FAILED: 0 };
            aOrders.forEach(function (o) { if (mCounts[o.Status] !== undefined) { mCounts[o.Status] += 1; } });
            var aData = Object.keys(mCounts).map(function (k) { return { status: k, count: mCounts[k] }; });
            this.getView().setModel(new JSONModel({ items: aData }), "statusChart");
        },

        _buildRecentOrders: function (aOrders) {
            var aRecent = aOrders.slice()
                .sort(function (a, b) { return new Date(b.OrderDate) - new Date(a.OrderDate); })
                .slice(0, 10);
            this.getView().setModel(new JSONModel({ items: aRecent }), "recent");
        },

        /* ------------------- formatters used by the view ------------------- */

        fmtMoney: function (nAmount) {
            var n = Number(nAmount) || 0;
            if (Math.abs(n) >= 1000000) {
                return (n / 1000000).toFixed(2) + "M";
            }
            return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        },

        statusText: function (sStatus) {
            if (!sStatus) { return ""; }
            var sText = this.getResourceBundle().getText("status." + sStatus);
            return (sText && sText.indexOf("status.") !== 0) ? sText : sStatus;
        },

        statusState: function (sStatus) {
            switch (sStatus) {
                case "SYNCED_S4": return "Success";
                case "APPROVED": return "Success";
                case "REJECTED": return "Error";
                case "SYNC_FAILED": return "Error";
                case "PENDING_L1": return "Warning";
                case "PENDING_L2": return "Warning";
                default: return "None";
            }
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /* ------------------------------ actions ------------------------------ */

        onRefresh: function () {
            this._refreshKpis();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        },

        onOrderPress: function (oEvent) {
            var sPath = oEvent.getSource().getBindingContext("recent").getPath();
            var sId = this.getView().getModel("recent").getProperty(sPath + "/ID");
            this.getOwnerComponent().getRouter().navTo("orderDetail", { orderId: sId });
        },

        onNavCreate: function () {
            this.getOwnerComponent().getRouter().navTo("createOrder");
        }
    });
});
