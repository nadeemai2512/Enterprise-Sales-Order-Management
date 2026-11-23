sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Fragment",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Controller, JSONModel, Fragment, MessageBox, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.CreditRisk", {

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this.getView().setModel(new JSONModel({
                totalExposure: 0, totalLimit: 0, overLimitCount: 0,
                blockedCount: 0, currency: "USD", busy: false
            }), "credit");
            this.getOwnerComponent().getRouter().getRoute("creditRisk")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refresh();
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        _rowFromCustomer: function (oCustomer) {
            var nLimit = Number(oCustomer.CreditLimit) || 0;
            var nExposure = Number(oCustomer.CurrentExposure) || 0;
            var iPct = nLimit > 0 ? Math.round((nExposure / nLimit) * 100) : 0;
            var nRemaining = Math.max(0, Math.round((nLimit - nExposure) * 100) / 100);
            return {
                ID: oCustomer.ID,
                Name: oCustomer.Name,
                S4CustomerID: oCustomer.S4CustomerID || "",
                RiskCategory: oCustomer.RiskCategory,
                riskState: oCustomer.RiskCategory === "HIGH" ? "Error"
                    : (oCustomer.RiskCategory === "MEDIUM" ? "Warning" : "Success"),
                CreditLimit: nLimit,
                CurrentExposure: nExposure,
                Remaining: nRemaining,
                CurrencyUnit: oCustomer.Currency || "USD",
                utilization: Math.min(100, iPct),
                utilizationText: iPct + " %",
                utilizationState: iPct > 100 ? "Error" : (iPct > 80 ? "Warning" : "Success"),
                barColor: iPct > 100 ? "Error" : (iPct > 80 ? "Critical" : "Good"),
                IsBlocked: !!oCustomer.IsBlocked,
                highlight: iPct > 100 || oCustomer.IsBlocked ? "Error"
                    : (iPct > 80 ? "Warning" : "None")
            };
        },

        /** Read all customers live from the backend and derive the risk rows. */
        _refresh: function () {
            var oModel = this._oDataModel;
            var that = this;
            this.getView().getModel("credit").setProperty("/busy", true);

            oModel.bindList("/Customers").requestContexts(0, 500).then(function (aCtxs) {
                var aCustomers = aCtxs.map(function (oCtx) { return oCtx.getObject(); });
                var aRows = aCustomers.map(function (oCustomer) { return that._rowFromCustomer(oCustomer); });

                var oCredit = that.getView().getModel("credit");
                that._aRows = aRows;
                oCredit.setProperty("/items", aRows);
                oCredit.setProperty("/totalExposure",
                    aCustomers.reduce(function (s, c) { return s + (Number(c.CurrentExposure) || 0); }, 0));
                oCredit.setProperty("/totalLimit",
                    aCustomers.reduce(function (s, c) { return s + (Number(c.CreditLimit) || 0); }, 0));
                oCredit.setProperty("/overLimitCount", aRows.filter(function (r) {
                    return r.CurrentExposure > r.CreditLimit;
                }).length);
                oCredit.setProperty("/blockedCount", aRows.filter(function (r) { return r.IsBlocked; }).length);
                oCredit.setProperty("/currency", (aCustomers[0] && aCustomers[0].Currency) || "USD");
                oCredit.setProperty("/busy", false);
            }).catch(function (oErr) {
                that.getView().getModel("credit").setProperty("/busy", false);
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("common.loadFailed"));
            });
        },

        onSearch: function (oEvent) {
            var sQuery = (oEvent.getParameter("newValue") || "").toLowerCase();
            var oModel = this.getView().getModel("credit");
            var aRows = this._aRows || oModel.getProperty("/items") || [];
            // Client-side filter over the already-loaded backend rows.
            oModel.setProperty("/items", sQuery
                ? aRows.filter(function (r) { return String(r.Name).toLowerCase().indexOf(sQuery) > -1; })
                : aRows);
        },

        onRefresh: function () {
            this._refresh();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        },

        /** Reuse the backend getCustomerCreditSummary action + summary dialog. */
        onCreditSummary: function (oEvent) {
            var sPath = oEvent.getSource().getBindingContext("credit").getPath();
            var sId = this.getView().getModel("credit").getProperty(sPath + "/ID");
            var that = this;
            var oAction = this._oDataModel.bindContext("/getCustomerCreditSummary(...)");
            oAction.setParameter("customerID", sId);
            oAction.execute().then(function () {
                var oResult = oAction.getBoundContext().getObject();
                that.getView().setModel(new JSONModel(oResult), "summary");
                if (!that._oSummaryDialog) {
                    Fragment.load({
                        name: "blueeyes.sales.salesorder.ui.fragment.CustomerCreditSummary",
                        controller: that
                    }).then(function (oDialog) {
                        that._oSummaryDialog = oDialog;
                        that.getView().addDependent(oDialog);
                        oDialog.open();
                    });
                } else {
                    that._oSummaryDialog.open();
                }
            }).catch(function (oErr) {
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("common.loadFailed"));
            });
        },

        onCloseSummary: function () {
            if (this._oSummaryDialog) { this._oSummaryDialog.close(); }
        }
    });
});
