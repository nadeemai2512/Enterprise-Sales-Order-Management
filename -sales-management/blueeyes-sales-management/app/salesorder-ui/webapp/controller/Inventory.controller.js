sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast"
], function (Controller, JSONModel, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Inventory", {

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this.getView().setModel(new JSONModel({
                activeCount: 0, reservedQty: 0, lowStockCount: 0, busy: false
            }), "inven");
            this.getOwnerComponent().getRouter().getRoute("inventory")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refresh();
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /**
         * Compute the stock-overview levels (share of stock vs. the largest
         * product stock) from the live product rows and aggregate the KPIs.
         */
        _refresh: function () {
            var oModel = this.getOwnerComponent().getODataModel();
            var that = this;
            this.getView().getModel("inven").setProperty("/busy", true);

            Promise.all([
                oModel.bindList("/Products").requestContexts(0, 500),
                oModel.bindList("/InventoryReservations").requestContexts(0, 500)
            ]).then(function (aResult) {
                var aProducts = aResult[0].map(function (oCtx) { return oCtx.getObject(); });
                var aReservations = aResult[1].map(function (oCtx) { return oCtx.getObject(); });

                var iMax = aProducts.reduce(function (m, p) {
                    return Math.max(m, Number(p.StockAvailable) || 0);
                }, 0);
                aProducts.forEach(function (p) {
                    var n = Number(p.StockAvailable) || 0;
                    var iPct = iMax > 0 ? Math.round((n / iMax) * 100) : 0;
                    p.level = iPct;
                    p.levelText = n + " / " + iMax;
                });

                var aActive = aReservations.filter(function (r) { return r.ReservationStatus === "ACTIVE"; });
                that.getView().getModel("inven").setProperty("/activeCount", aActive.length);
                that.getView().getModel("inven").setProperty("/reservedQty",
                    aActive.reduce(function (s, r) { return s + (Number(r.QuantityReserved) || 0); }, 0));
                that.getView().getModel("inven").setProperty("/lowStockCount",
                    aProducts.filter(function (p) { return (Number(p.StockAvailable) || 0) <= (Number(p.LowStockThreshold) || 0); }).length);
                that.getView().getModel("inven").setProperty("/busy", false);
            }).catch(function (oErr) {
                that.getView().getModel("inven").setProperty("/busy", false);
                MessageToast.show((oErr && oErr.message) || that.getResourceBundle().getText("common.loadFailed"));
            });

            // Keep both live OData tables fresh.
            ["stockTable", "reservationsTable"].forEach(function (sId) {
                var oBinding = that.byId(sId).getBinding("items");
                if (oBinding) { oBinding.refresh(); }
            });
        },

        onRefresh: function () {
            this._refresh();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        }
    });
});
