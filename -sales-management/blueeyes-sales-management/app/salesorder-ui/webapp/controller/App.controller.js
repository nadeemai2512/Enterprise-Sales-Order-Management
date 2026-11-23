sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel"
], function (Controller, JSONModel) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.App", {

        onInit: function () {
            this.getView().addStyleClass(this.getOwnerComponent().getContentDensityClass());
            this._buildNavModel();

            // Keep the side-navigation selection in sync with the active route
            // (deep links / browser back-forward buttons included).
            this.getOwnerComponent().getRouter().attachRoutePatternMatched(
                this._onRoutePatternMatched, this);
        },

        /**
         * Build the side-navigation model.
         *
         * SAPUI5 expression bindings ({= ... }) cannot call .some(callback) or
         * resolve dynamic model paths, so the visibility flag and the i18n
         * title are resolved here and stored as plain booleans / strings on
         * the JSON model. The XML view binds simply with
         * visible="{nav>visible}" and text="{nav>title}".
         */
        _buildNavModel: function () {
            var oComponent = this.getOwnerComponent();
            var oUserModel = oComponent.getModel("user");
            var oI18n = oComponent.getModel("i18n");
            var that = this;

            // Static navigation declaration: key (= route name), icon,
            // i18n key, roles allowed to see the entry.
            var aNav = [
                { key: "createOrder",   icon: "sap-icon://sales-order",  titleKey: "nav.createOrder",    roles: ["SalesRep", "Admin"] },
                { key: "myOrders",      icon: "sap-icon://list",         titleKey: "nav.myOrders",       roles: ["SalesRep", "SalesManager", "FinanceDirector", "Admin"] },
                { key: "l1inbox",       icon: "sap-icon://approvals",    titleKey: "nav.l1Inbox",        roles: ["SalesManager", "Admin"] },
                { key: "l2inbox",       icon: "sap-icon://process",      titleKey: "nav.l2Inbox",        roles: ["FinanceDirector", "Admin"] },
                { key: "customers",     icon: "sap-icon://customer",     titleKey: "nav.customers",      roles: ["Admin", "SalesRep"] },
                { key: "products",      icon: "sap-icon://product",      titleKey: "nav.products",       roles: ["Admin", "SalesRep"] },
                { key: "inventory",     icon: "sap-icon://inbox",        titleKey: "nav.inventory",      roles: ["Admin", "SalesRep", "SalesManager"] },
                { key: "pricing",       icon: "sap-icon://sales-quote",        titleKey: "nav.pricing",        roles: ["Admin", "SalesRep", "SalesManager"] },
                { key: "creditRisk",    icon: "sap-icon://alert",        titleKey: "nav.creditRisk",     roles: ["Admin", "FinanceDirector", "SalesManager"] },
                { key: "notifications", icon: "sap-icon://bell",         titleKey: "nav.notifications",  roles: ["SalesRep", "SalesManager", "FinanceDirector", "Admin"] },
                { key: "integration",   icon: "sap-icon://sys-monitor",   titleKey: "nav.integration",    roles: ["Admin"] }
            ];

            function fnHasRole(sRole) {
                return !!(oUserModel && oUserModel.getProperty("/roles/" + sRole));
            }

            function fnInitials(sName) {
                var aParts = String(sName || "").trim().split(/\s+/);
                if (!aParts[0]) { return ""; }
                return aParts.length === 1
                    ? aParts[0].slice(0, 2).toUpperCase()
                    : (aParts[0][0] + aParts[aParts.length - 1][0]).toUpperCase();
            }

            function applyModel(oBundle) {
                aNav.forEach(function (oItem) {
                    oItem.title = (oBundle && oBundle.getText)
                        ? (oBundle.getText(oItem.titleKey) || oItem.titleKey)
                        : oItem.titleKey;
                    oItem.visible = !oItem.roles || oItem.roles.length === 0
                        || oItem.roles.some(fnHasRole);
                });
                var oNavModel = new JSONModel({
                    items: aNav,
                    selected: "dashboard"
                });
                // Map the detail route to its parent list entry for selection.
                oNavModel.setProperty("/detailRoutes", {
                    orderDetail: "myOrders"
                });
                that.getView().setModel(oNavModel, "nav");
                that._oNavModel = oNavModel;
            }

            // ResourceModel.getResourceBundle() may return a Promise (UI5
            // 1.66+) or the sync bundle; handle both and degrade gracefully.
            var vBundle = oI18n && oI18n.getResourceBundle();
            if (vBundle && typeof vBundle.then === "function") {
                vBundle.then(applyModel, applyModel.bind(null, null));
            } else {
                applyModel(vBundle);
            }

            // Two-letter initials for the header avatar.
            var oUser = oUserModel && oUserModel.getData();
            if (oUser) {
                oUserModel.setProperty("/initials", fnInitials(oUser.name || oUser.id));
            }
        },

        /** Highlight the nav entry matching the current route. */
        _onRoutePatternMatched: function (oEvent) {
            if (!this._oNavModel) { return; }
            var sRouteName = oEvent.getParameter("name");
            var sKey = this._oNavModel.getProperty("/detailRoutes/" + sRouteName) || sRouteName;
            // Only highlight routes that exist in the nav list.
            var aItems = this._oNavModel.getProperty("/items") || [];
            if (aItems.some(function (o) { return o.key === sKey; })) {
                this._oNavModel.setProperty("/selected", sKey);
            } else {
                this._oNavModel.setProperty("/selected", "");
            }
        },

        /** Toggle the side navigation on small screens. */
        onSideNavButtonPress: function () {
            var oToolPage = this.byId("toolPage");
            oToolPage.setSideExpanded(!oToolPage.getSideExpanded());
        },

        /** Navigate to the selected route. */
        onSideNavSelect: function (oEvent) {
            var sKey = oEvent.getParameter("item").getKey();
            if (sKey) {
                // Route names and nav keys are identical by design.
                this.getOwnerComponent().getRouter().navTo(sKey);
            }
        }
    });
});
