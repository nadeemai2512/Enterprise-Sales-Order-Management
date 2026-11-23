sap.ui.define([
    "sap/ui/core/UIComponent",
    "sap/ui/Device",
    "blueeyes/sales/salesorder/ui/model/models"
], function (UIComponent, Device, models) {
    "use strict";

    return UIComponent.extend("blueeyes.sales.salesorder.ui.Component", {

        metadata: {
            manifest: "json"
        },

        /**
         * Component initialization.
         * Sets up the device model, the JSON view-state model used by the
         * sales-order creation screen, the KPI model (populated by the
         * dashboard controller from backend data) and the user model
         * (XSUAA scopes / local-development fallback).
         */
        init: function () {
            UIComponent.prototype.init.apply(this, arguments);

            this.setModel(models.createDeviceModel(), "device");
            this.setModel(models.createViewStateModel(), "viewState");
            this.setModel(models.createKpiModel(), "kpi");
            this.setModel(models.createUserModel(), "user");

            this.getRouter().initialize();
        },

        /** Convenience accessor for the OData v4 model (named "odata"). */
        getODataModel: function () {
            return this.getModel("odata");
        },

        /** Convenience accessor returning the content density class. */
        getContentDensityClass: function () {
            if (this._sContentDensityClass === undefined) {
                if (Device.support.touch) {
                    this._sContentDensityClass = "sapUiSizeCozy";
                } else {
                    this._sContentDensityClass = "sapUiSizeCompact";
                }
            }
            return this._sContentDensityClass;
        }
    });
});
