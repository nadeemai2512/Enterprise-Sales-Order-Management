sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/m/MessageToast",
    "blueeyes/sales/salesorder/ui/model/formatter"
], function (Controller, JSONModel, Filter, FilterOperator, MessageToast, Formatter) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.MyOrders", {

        /** Backend Edm.Date arrives as "yyyy-MM-dd" - format it directly. */
        fmtDate: function (vDate) {
            return Formatter.formatDate(vDate);
        },

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this.getView().setModel(new JSONModel({
                status: "", orderNumber: "", busy: false
            }), "filter");
            this.getOwnerComponent().getRouter().getRoute("myOrders")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            // Reload from the backend so newly created / changed orders appear.
            this._refreshList();
        },

        _refreshList: function () {
            var oBinding = this.byId("ordersTable").getBinding("items");
            if (oBinding) { oBinding.refresh(); }
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        onRefresh: function () {
            this._refreshList();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        },

        /** Server-side filtering through the OData v4 list binding. */
        onFilter: function () {
            var oFilter = this.getView().getModel("filter").getData();
            var aFilters = [];
            if (oFilter.status) {
                aFilters.push(new Filter("Status", FilterOperator.EQ, oFilter.status));
            }
            if (oFilter.orderNumber) {
                aFilters.push(new Filter("OrderNumber", FilterOperator.Contains, oFilter.orderNumber));
            }
            this.byId("ordersTable").getBinding("items").filter(aFilters);
        },

        onReset: function () {
            this.getView().getModel("filter").setData({ status: "", orderNumber: "", busy: false });
            this.byId("ordersTable").getBinding("items").filter([]);
        },

        onRowPress: function (oEvent) {
            var sId = oEvent.getSource().getBindingContext("odata").getProperty("ID");
            this.getOwnerComponent().getRouter().navTo("orderDetail", { orderId: sId });
        }
    });
});
