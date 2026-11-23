sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Controller, JSONModel, Filter, FilterOperator, MessageBox, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Approval", {

        /** Route + inbox status handled by this controller (overridden by L2). */
        _sRoute: "l1inbox",
        _sStatus: "PENDING_L1",
        _nLevel: 1,

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this._oDetailModel = new JSONModel({
                order: null, items: [], customer: null, history: [], busy: false
            });
            this.getView().setModel(this._oDetailModel, "detail");
            this.getOwnerComponent().getRouter().getRoute(this._sRoute)
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._loadInbox();
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /** Filter the inbox table server-side to the pending status and refresh. */
        _loadInbox: function () {
            var oBinding = this.byId("approvalTable").getBinding("items");
            if (!oBinding) { return; }
            oBinding.filter([new Filter("Status", FilterOperator.EQ, this._sStatus)]);
            // filter() with the same value does not always re-fetch, so force a
            // refresh so a just-approved/rejected order leaves the inbox.
            oBinding.refresh();
        },

        /** Load full order details + approval history when an order is selected. */
        onOrderSelect: function (oEvent) {
            var oCtx = oEvent.getParameter("listItem").getBindingContext("odata");
            if (!oCtx) { return; }
            this._loadDetail(oCtx.getProperty("ID"));
        },

        _loadDetail: function (sOrderId) {
            var that = this;
            this._oDetailModel.setProperty("/busy", true);

            this._oDataModel.bindContext("/SalesOrders(" + sOrderId + ")")
                .requestObject().then(function (oOrder) {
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
                            .then(function (oProduct) { oItem.ProductName = oProduct.Name; return oItem; })
                            .catch(function () { oItem.ProductName = oItem.Product_ID; return oItem; });
                    }));
                }).then(function (aItems) {
                    that._oDetailModel.setProperty("/items", aItems);
                    // Approval history via the unbound action.
                    var oAction = that._oDataModel.bindContext("/getOrderApprovalHistory(...)");
                    oAction.setParameter("orderID", sOrderId);
                    return oAction.execute().then(function () {
                        return oAction.getBoundContext().getObject();
                    });
                }).then(function (vHistory) {
                    var aHistory = (vHistory && vHistory.value) ? vHistory.value
                        : (Array.isArray(vHistory) ? vHistory : []);
                    that._oDetailModel.setProperty("/history", aHistory);
                    that._oDetailModel.setProperty("/busy", false);
                }).catch(function (oErr) {
                    that._oDetailModel.setProperty("/busy", false);
                    MessageBox.error((oErr && oErr.message) ? oErr.message
                        : that.getResourceBundle().getText("common.loadFailed"));
                });
        },

        onApprove: function () {
            var oOrder = this._oDetailModel.getProperty("/order");
            if (!oOrder) { return; }
            var sComments = this.byId("commentsArea").getValue();
            if (!sComments || sComments.trim() === "") {
                MessageBox.error(this.getResourceBundle().getText("appr.commentsRequired"));
                return;
            }
            this._callDecision(oOrder.ID, "APPROVED", sComments);
        },

        onReject: function () {
            var oOrder = this._oDetailModel.getProperty("/order");
            if (!oOrder) { return; }
            var sComments = this.byId("commentsArea").getValue();
            if (!sComments || sComments.trim() === "") {
                MessageBox.error(this.getResourceBundle().getText("appr.commentsRequired"));
                return;
            }
            this._callDecision(oOrder.ID, "REJECTED", sComments);
        },

        _callDecision: function (sOrderId, sDecision, sComments) {
            var that = this;
            var sAction = sDecision === "APPROVED" ? "/approveOrder(...)" : "/rejectOrder(...)";
            var oAction = this._oDataModel.bindContext(sAction);
            oAction.setParameter("orderID", sOrderId);
            oAction.setParameter("level", this._nLevel);
            oAction.setParameter("comments", sComments);
            oAction.execute().then(function () {
                var oResult = oAction.getBoundContext().getObject();
                MessageToast.show((oResult && oResult.message) || that.getResourceBundle().getText(
                    sDecision === "APPROVED" ? "appr.approveAck" : "appr.rejectAck"));
                that.byId("commentsArea").setValue("");
                // Clear the right panel and reload the inbox from the backend.
                that._oDetailModel.setProperty("/order", null);
                that._oDetailModel.setProperty("/items", []);
                that._oDetailModel.setProperty("/customer", null);
                that._oDetailModel.setProperty("/history", []);
                that._loadInbox();
            }).catch(function (oErr) {
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("appr.decisionFailed"));
            });
        }
    });
});
