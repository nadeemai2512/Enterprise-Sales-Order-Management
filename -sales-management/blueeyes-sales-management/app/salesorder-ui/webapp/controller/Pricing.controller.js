sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast"
], function (Controller, JSONModel, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Pricing", {

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this.getView().setModel(new JSONModel({
                // Business rules mirror srv/utils/constants.js (single source
                // of truth on the backend).
                taxRate: 18, autoMax: 10000, l1Max: 50000, busy: false
            }), "pricing");
            this.getOwnerComponent().getRouter().getRoute("pricing")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refresh();
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /**
         * Derive per-product net prices for the two volume-discount rungs and
         * the customer-tier aggregation from live backend data.
         */
        _refresh: function () {
            var oModel = this._oDataModel;
            var that = this;
            this.getView().getModel("pricing").setProperty("/busy", true);

            Promise.all([
                oModel.bindList("/Products").requestContexts(0, 500),
                oModel.bindList("/Customers").requestContexts(0, 500)
            ]).then(function (aResult) {
                var aProducts = aResult[0].map(function (oCtx) { return oCtx.getObject(); });
                var aCustomers = aResult[1].map(function (oCtx) { return oCtx.getObject(); });

                // Per-product pricing columns (volume rungs 100+ / 50+),
                // materialized into a JSON model for the joined table.
                var aRows = aProducts.map(function (p) {
                    var nPrice = Number(p.BasePrice) || 0;
                    var nCap = Number(p.MaxDiscountAllowed) || 0;
                    return {
                        ID: p.ID,
                        ProductCode: p.ProductCode,
                        Name: p.Name,
                        BasePrice: nPrice,
                        Currency: p.Currency,
                        MaxDiscountAllowed: Number(p.MaxDiscountAllowed) || 0,
                        net100: Math.round(nPrice * Math.max(0, 1 - Math.min(10, nCap) / 100) * 100) / 100,
                        net50: Math.round(nPrice * Math.max(0, 1 - Math.min(5, nCap) / 100) * 100) / 100
                    };
                });
                that.getView().setModel(new JSONModel({ items: aRows }), "pricingRows");

                // Customer tier aggregation.
                var mTiers = { STANDARD: { count: 0, sum: 0 }, GOLD: { count: 0, sum: 0 }, PLATINUM: { count: 0, sum: 0 } };
                aCustomers.forEach(function (c) {
                    var oTier = mTiers[c.CustomerTier] || mTiers.STANDARD;
                    oTier.count += 1;
                    oTier.sum += Number(c.CreditLimit) || 0;
                });
                var aTiers = Object.keys(mTiers).map(function (sTier) {
                    return {
                        tier: sTier,
                        bonus: sTier === "PLATINUM" ? 5 : (sTier === "GOLD" ? 2 : 0),
                        count: mTiers[sTier].count,
                        avgCredit: mTiers[sTier].count ? Math.round(mTiers[sTier].sum / mTiers[sTier].count * 100) / 100 : 0
                    };
                });
                that.getView().setModel(new JSONModel({ items: aTiers }), "tiers");
                that.getView().getModel("pricing").setProperty("/busy", false);
            }).catch(function (oErr) {
                that.getView().getModel("pricing").setProperty("/busy", false);
                MessageToast.show((oErr && oErr.message) || that.getResourceBundle().getText("common.loadFailed"));
            });
        },

        onRefresh: function () {
            this._refresh();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        }
    });
});
