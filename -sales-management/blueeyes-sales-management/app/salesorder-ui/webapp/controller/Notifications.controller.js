sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast"
], function (Controller, JSONModel, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Notifications", {

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this._oUser = this.getOwnerComponent().getModel("user");
            this.getView().setModel(new JSONModel({ items: [], busy: false }), "notif");
            this.getOwnerComponent().getRouter().getRoute("notifications")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refresh();
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /**
         * Build the notification feed from real backend entities:
         *  - orders pending at the approval levels the current user owns
         *  - orders whose S/4HANA sync failed (retry available)
         *  - products at/below their low-stock threshold
         *  - the latest approval decisions
         */
        _refresh: function () {
            var oModel = this._oDataModel;
            var that = this;
            this.getView().getModel("notif").setProperty("/busy", true);

            Promise.all([
                oModel.bindList("/SalesOrders").requestContexts(0, 1000),
                oModel.bindList("/Products").requestContexts(0, 500)
            ]).then(function (aResult) {
                var aOrders = aResult[0].map(function (oCtx) { return oCtx.getObject(); });
                var aProducts = aResult[1].map(function (oCtx) { return oCtx.getObject(); });
                var oRB = that.getResourceBundle();
                var bIsManager = that._oUser.getProperty("/roles/SalesManager") || that._oUser.getProperty("/roles/Admin");
                var bIsFinance = that._oUser.getProperty("/roles/FinanceDirector") || that._oUser.getProperty("/roles/Admin");
                var aItems = [];

                aOrders.forEach(function (oOrder) {
                    if (oOrder.Status === "PENDING_L1" && bIsManager) {
                        aItems.push({
                            icon: "sap-icon://approvals", color: "#e9730f",
                            title: oRB.getText("notif.l1Title", [oOrder.OrderNumber]),
                            description: oRB.getText("notif.l1Desc", [Number(oOrder.TotalAmount).toFixed(2) + " " + oOrder.Currency]),
                            statusText: oRB.getText("status.PENDING_L1"), state: "Warning",
                            route: "l1inbox", orderNumber: oOrder.OrderNumber
                        });
                    }
                    if (oOrder.Status === "PENDING_L2" && bIsFinance) {
                        aItems.push({
                            icon: "sap-icon://process", color: "#e9730f",
                            title: oRB.getText("notif.l2Title", [oOrder.OrderNumber]),
                            description: oRB.getText("notif.l2Desc", [Number(oOrder.TotalAmount).toFixed(2) + " " + oOrder.Currency]),
                            statusText: oRB.getText("status.PENDING_L2"), state: "Warning",
                            route: "l2inbox", orderNumber: oOrder.OrderNumber
                        });
                    }
                    if (oOrder.Status === "SYNC_FAILED") {
                        aItems.push({
                            icon: "sap-icon://synchronize", color: "#ee3939",
                            title: oRB.getText("notif.syncFailedTitle", [oOrder.OrderNumber]),
                            description: oRB.getText("notif.syncFailedDesc", [oOrder.S4SyncRetryCount || 0]),
                            statusText: oRB.getText("status.SYNC_FAILED"), state: "Error",
                            route: "integration", orderNumber: oOrder.OrderNumber
                        });
                    }
                });

                aProducts.forEach(function (oProduct) {
                    if ((Number(oProduct.StockAvailable) || 0) <= (Number(oProduct.LowStockThreshold) || 0)) {
                        aItems.push({
                            icon: "sap-icon://inventory", color: "#ee3939",
                            title: oRB.getText("notif.lowStockTitle", [oProduct.Name]),
                            description: oRB.getText("notif.lowStockDesc", [oProduct.StockAvailable, oProduct.LowStockThreshold]),
                            statusText: oRB.getText("prod.lowStockWarning"), state: "Error",
                            route: "products", orderNumber: ""
                        });
                    }
                });

                that.getView().getModel("notif").setProperty("/items", aItems);
                that.getView().getModel("notif").setProperty("/busy", false);
            }).catch(function (oErr) {
                that.getView().getModel("notif").setProperty("/busy", false);
                MessageToast.show((oErr && oErr.message) || that.getResourceBundle().getText("common.loadFailed"));
            });
        },

        onRefresh: function () {
            this._refresh();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        },

        onItemPress: function (oEvent) {
            var sPath = oEvent.getSource().getBindingContext("notif").getPath();
            var oItem = this.getView().getModel("notif").getProperty(sPath);
            if (oItem && oItem.route) {
                this.getOwnerComponent().getRouter().navTo(oItem.route);
            }
        }
    });
});
