sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/core/routing/History",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Controller, JSONModel, Filter, FilterOperator, History, MessageBox, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.OrderDetail", {

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this._oUser = this.getOwnerComponent().getModel("user");
            this._oDetailModel = new JSONModel({
                order: null, customer: null, items: [], history: [],
                reservations: [], integrations: [], busy: false
            });
            this.getView().setModel(this._oDetailModel, "detail");
            this.getOwnerComponent().getRouter().getRoute("orderDetail")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        _onRouteMatched: function (oEvent) {
            var sId = oEvent.getParameter("arguments").orderId;
            // Route parameters are not JSON-quoted: build key predicates as
            // SalesOrders(<guid>) - CAP rejects quoted Edm.Guid literals.
            this._loadDetail(sId);
        },

        /** Back navigation: browser history first, else the orders list. */
        onNavBack: function () {
            var oHistory = History.getInstance();
            var sPreviousHash = oHistory.getPreviousHash();
            if (sPreviousHash !== undefined) {
                window.history.go(-1);
            } else {
                this.getOwnerComponent().getRouter().navTo("myOrders");
            }
        },

        /** Format a backend timestamp for display. */
        _fmtTs: function (sIso) {
            if (!sIso) { return ""; }
            var oDate = new Date(sIso);
            if (isNaN(oDate.getTime())) { return String(sIso); }
            var p = function (n) { return String(n).padStart(2, "0"); };
            return oDate.getFullYear() + "-" + p(oDate.getMonth() + 1) + "-" + p(oDate.getDate())
                + " " + p(oDate.getHours()) + ":" + p(oDate.getMinutes());
        },

        _statusState: function (sStatus) {
            switch (sStatus) {
                case "SYNCED_S4": case "APPROVED": return "Success";
                case "REJECTED": case "SYNC_FAILED": return "Error";
                case "PENDING_L1": case "PENDING_L2": return "Warning";
                default: return "None";
            }
        },

        _loadDetail: function (sOrderId) {
            var that = this;
            this._oDetailModel.setProperty("/busy", true);

            this._oDataModel.bindContext("/SalesOrders(" + sOrderId + ")")
                .requestObject().then(function (oOrder) {
                    if (!oOrder) { throw new Error("Order not found"); }
                    oOrder.statusState = that._statusState(oOrder.Status);
                    that._oDetailModel.setProperty("/order", oOrder);
                    return that._oDataModel.bindContext("/Customers(" + oOrder.Customer_ID + ")").requestObject();
                }).then(function (oCustomer) {
                    that._oDetailModel.setProperty("/customer", oCustomer);
                    var oItemBinding = that._oDataModel.bindList("/SalesOrderItems");
                    oItemBinding.filter([new Filter("Order_ID", FilterOperator.EQ, sOrderId)]);
                    return oItemBinding.requestContexts(0, 100);
                }).then(function (aItemCtxs) {
                    var aItems = aItemCtxs.map(function (oCtx) { return oCtx.getObject(); });
                    // Enrich each item with the product name for display.
                    return Promise.all(aItems.map(function (oItem) {
                        return that._oDataModel.bindContext("/Products(" + oItem.Product_ID + ")").requestObject()
                            .then(function (oProduct) {
                                oItem.ProductName = oProduct.Name;
                                oItem.ProductCode = oProduct.ProductCode;
                                return oItem;
                            })
                            .catch(function () { oItem.ProductName = oItem.Product_ID; return oItem; });
                    }));
                }).then(function (aItems) {
                    that._oDetailModel.setProperty("/items", aItems);
                    var oAction = that._oDataModel.bindContext("/getOrderApprovalHistory(...)");
                    oAction.setParameter("orderID", sOrderId);
                    return oAction.execute().then(function () {
                        return oAction.getBoundContext().getObject();
                    });
                }).then(function (vHistory) {
                    // Array-returning actions arrive either as a plain array
                    // or wrapped in {value: [...]}, depending on the model.
                    var aHistory = (vHistory && vHistory.value) ? vHistory.value
                        : (Array.isArray(vHistory) ? vHistory : []);
                    that._oDetailModel.setProperty("/history", aHistory);
                    var oResBinding = that._oDataModel.bindList("/InventoryReservations");
                    oResBinding.filter([new Filter("Order_ID", FilterOperator.EQ, sOrderId)]);
                    return oResBinding.requestContexts(0, 100);
                }).then(function (aResCtxs) {
                    var aReservations = aResCtxs.map(function (oCtx) { return oCtx.getObject(); });
                    return Promise.all(aReservations.map(function (oRes) {
                        oRes.ReservedAtFormatted = that._fmtTs(oRes.ReservedAt);
                        return that._oDataModel.bindContext("/Products(" + oRes.Product_ID + ")").requestObject()
                            .then(function (oProduct) {
                                oRes.ProductName = oProduct.Name;
                                return oRes;
                            })
                            .catch(function () { oRes.ProductName = oRes.Product_ID; return oRes; });
                    }));
                }).then(function (aReservations) {
                    that._oDetailModel.setProperty("/reservations", aReservations);
                    var oIntBinding = that._oDataModel.bindList("/IntegrationLogs");
                    oIntBinding.filter([new Filter("Order_ID", FilterOperator.EQ, sOrderId)]);
                    return oIntBinding.requestContexts(0, 100);
                }).then(function (aIntCtxs) {
                    var aIntegrations = aIntCtxs.map(function (oCtx) {
                        var oLog = oCtx.getObject();
                        oLog.CreatedAtFormatted = that._fmtTs(oLog.CreatedAt);
                        return oLog;
                    });
                    that._oDetailModel.setProperty("/integrations", aIntegrations);
                    that._oDetailModel.setProperty("/busy", false);
                }).catch(function (oErr) {
                    that._oDetailModel.setProperty("/busy", false);
                    MessageBox.error((oErr && oErr.message) ? oErr.message
                        : that.getResourceBundle().getText("common.loadFailed"));
                });
        },

        /* ------------------------------ actions ------------------------------ */

        /** Submit a DRAFT order through the backend action. */
        onSubmitDraft: function () {
            var sId = this._oDetailModel.getProperty("/order/ID");
            var that = this;
            var oAction = this._oDataModel.bindContext("/submitOrder(...)");
            oAction.setParameter("orderID", sId);
            oAction.execute().then(function () {
                var oResult = oAction.getBoundContext().getObject();
                MessageToast.show((oResult && oResult.message) || that.getResourceBundle().getText("so.submitted"));
                that._loadDetail(sId);
            }).catch(function (oErr) {
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("so.submitFailed"));
            });
        },

        onRetrySync: function () {
            var sId = this._oDetailModel.getProperty("/order/ID");
            var that = this;
            var oAction = this._oDataModel.bindContext("/retryS4Integration(...)");
            oAction.setParameter("orderID", sId);
            oAction.execute().then(function () {
                var oResult = oAction.getBoundContext().getObject();
                MessageToast.show((oResult && oResult.message) || that.getResourceBundle().getText("integ.retryDone"));
                that._loadDetail(sId);
            }).catch(function (oErr) {
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("integ.retryFailed"));
            });
        },

        onCancel: function () {
            var sId = this._oDetailModel.getProperty("/order/ID");
            var that = this;
            MessageBox.prompt(this.getResourceBundle().getText("det.cancelPrompt"), {
                title: this.getResourceBundle().getText("det.cancelOrder"),
                onClose: function (sAction, sValue) {
                    if (sAction !== MessageBox.Action.OK) { return; }
                    var oAction = that._oDataModel.bindContext("/cancelOrder(...)");
                    oAction.setParameter("orderID", sId);
                    oAction.setParameter("reason", sValue || "");
                    oAction.execute().then(function () {
                        var oResult = oAction.getBoundContext().getObject();
                        MessageToast.show((oResult && oResult.message) || that.getResourceBundle().getText("det.cancelled"));
                        that._loadDetail(sId);
                    }).catch(function (oErr) {
                        MessageBox.error((oErr && oErr.message) ? oErr.message
                            : that.getResourceBundle().getText("det.cancelFailed"));
                    });
                }
            });
        }
    });
});
