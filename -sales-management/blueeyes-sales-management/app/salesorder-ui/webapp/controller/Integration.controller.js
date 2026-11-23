sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Controller, MessageBox, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Integration", {

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this._oUser = this.getOwnerComponent().getModel("user");
            this.getOwnerComponent().getRouter().getRoute("integration")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refresh();
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /** Only SYNC_FAILED rows offer the retry action. */
        retryVisible: function (sStatus) {
            return sStatus === "FAILED";
        },

        /** Format the backend CreatedAt timestamp. */
        fmtTimestamp: function (sIso) {
            if (!sIso) { return ""; }
            var oDate = new Date(sIso);
            if (isNaN(oDate.getTime())) { return String(sIso); }
            var p = function (n) { return String(n).padStart(2, "0"); };
            return oDate.getFullYear() + "-" + p(oDate.getMonth() + 1) + "-" + p(oDate.getDate())
                + " " + p(oDate.getHours()) + ":" + p(oDate.getMinutes());
        },

        _refresh: function () {
            var oBinding = this.byId("integrationTable").getBinding("items");
            if (oBinding) { oBinding.refresh(); }
        },

        onRefresh: function () {
            this._refresh();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        },

        onRetry: function (oEvent) {
            if (!this._oUser.getProperty("/roles/Admin")) {
                MessageBox.error(this.getResourceBundle().getText("integ.adminOnly"));
                return;
            }
            var sOrderId = oEvent.getSource().data("orderId");
            var that = this;
            var oAction = this._oDataModel.bindContext("/retryS4Integration(...)");
            oAction.setParameter("orderID", sOrderId);
            oAction.execute().then(function () {
                var oResult = oAction.getBoundContext().getObject();
                MessageToast.show((oResult && oResult.message) || that.getResourceBundle().getText("integ.retryDone"));
                that._refresh();
            }).catch(function (oErr) {
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("integ.retryFailed"));
            });
        }
    });
});
