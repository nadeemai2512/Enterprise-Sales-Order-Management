sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Controller, JSONModel, MessageBox, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.SalesOrder", {

        onInit: function () {
            this._oView = this.getView();
            this._oViewState = this.getOwnerComponent().getModel("viewState");
            this._oView.setModel(this._oViewState, "viewState");
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this._oUser = this.getOwnerComponent().getModel("user");

            this.getOwnerComponent().getRouter().getRoute("createOrder")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            // Reset the in-progress order (fresh screen on every navigation).
            this._oViewState.setProperty("/order", {
                CustomerID: "",
                OrderDate: new Date(),
                Currency: "USD",
                items: []
            });
            this._oViewState.setProperty("/preview", this._emptyPreview());
            this._oViewState.setProperty("/customer", null);
            this._oViewState.setProperty("/submitEnabled", false);
            this._oViewState.setProperty("/busy", false);
        },

        _emptyPreview: function () {
            return {
                GrossAmount: 0, DiscountAmount: 0, NetAmount: 0, TaxAmount: 0, TotalAmount: 0,
                TaxRate: 0,
                CreditLimit: 0, CurrentExposure: 0, NewExposure: 0, CreditUtilization: 0,
                CreditOverrun: 0, RemainingCredit: 0, RecommendedApprovalLevel: "", ApprovalReason: ""
            };
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /* ---------------- Customer selection ---------------- */

        onCustomerChange: function (oEvent) {
            var sId = oEvent.getParameter("selectedItem").getKey();
            var that = this;
            this._oViewState.setProperty("/order/CustomerID", sId);

            // Key predicates for Edm.Guid keys must NOT be quoted (CAP 7.9
            // rejects quoted GUID literals).
            this._oDataModel.bindContext("/Customers(" + sId + ")")
                .requestObject().then(function (oCustomer) {
                    that._oViewState.setProperty("/customer", oCustomer);
                    that._validateAndToggleSubmit();
                    that._requestPreview();
                }).catch(function (oErr) {
                    that._oViewState.setProperty("/customer", null);
                    that._validateAndToggleSubmit();
                    MessageBox.error((oErr && oErr.message) ? oErr.message
                        : that.getResourceBundle().getText("common.loadFailed"));
                });
        },

        /* ---------------- Product line management ---------------- */

        onAddProduct: function () {
            var aItems = this._oViewState.getProperty("/order/items");
            aItems.push({
                ProductID: "",
                Quantity: 1,
                UnitPrice: 0,
                productName: "",
                stockAvailable: 0,
                maxDiscount: 0,
                valueState: "None",
                valueStateText: ""
            });
            this._oViewState.setProperty("/order/items", aItems);
            this._validateAndToggleSubmit();
        },

        onRemoveProduct: function (oEvent) {
            var sPath = oEvent.getSource().getBindingContext("viewState").getPath();
            var iIdx = parseInt(sPath.split("/").pop(), 10);
            var aItems = this._oViewState.getProperty("/order/items");
            aItems.splice(iIdx, 1);
            this._oViewState.setProperty("/order/items", aItems);
            this._validateAndToggleSubmit();
            if (aItems.length > 0 && this._oViewState.getProperty("/customer")) {
                this._requestPreview();
            } else {
                this._oViewState.setProperty("/preview", this._emptyPreview());
            }
        },

        onProductChange: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext("viewState");
            var sId = oEvent.getParameter("selectedItem").getKey();
            var that = this;
            this._oDataModel.bindContext("/Products(" + sId + ")")
                .requestObject().then(function (oProduct) {
                    that._oViewState.setProperty(oCtx.getPath() + "/productName", oProduct.Name);
                    that._oViewState.setProperty(oCtx.getPath() + "/UnitPrice", Number(oProduct.BasePrice));
                    that._oViewState.setProperty(oCtx.getPath() + "/stockAvailable", oProduct.StockAvailable);
                    that._oViewState.setProperty(oCtx.getPath() + "/maxDiscount", oProduct.MaxDiscountAllowed);
                    that._validateLine(oCtx);
                    that._validateAndToggleSubmit();
                    that._requestPreview();
                }).catch(function (oErr) {
                    MessageBox.error((oErr && oErr.message) ? oErr.message
                        : that.getResourceBundle().getText("common.loadFailed"));
                });
        },

        onQuantityChange: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext("viewState");
            this._validateLine(oCtx);
            this._validateAndToggleSubmit();
            this._requestPreview();
        },

        /** Validate a single line: positive qty, stock availability. */
        _validateLine: function (oCtx) {
            var iQty = parseInt(this._oViewState.getProperty(oCtx.getPath() + "/Quantity"), 10);
            var sProductID = this._oViewState.getProperty(oCtx.getPath() + "/ProductID");
            var iStock = parseInt(this._oViewState.getProperty(oCtx.getPath() + "/stockAvailable"), 10) || 0;

            if (!sProductID) {
                this._oViewState.setProperty(oCtx.getPath() + "/valueState", "None");
                this._oViewState.setProperty(oCtx.getPath() + "/valueStateText", "");
                return;
            }
            if (!Number.isInteger(iQty) || iQty <= 0) {
                this._oViewState.setProperty(oCtx.getPath() + "/valueState", "Error");
                this._oViewState.setProperty(oCtx.getPath() + "/valueStateText",
                    this.getResourceBundle().getText("so.validation.invalidQty"));
                return;
            }
            if (iQty > iStock) {
                this._oViewState.setProperty(oCtx.getPath() + "/valueState", "Error");
                this._oViewState.setProperty(oCtx.getPath() + "/valueStateText",
                    this.getResourceBundle().getText("so.validation.insufficientStock"));
                return;
            }
            this._oViewState.setProperty(oCtx.getPath() + "/valueState", "None");
            this._oViewState.setProperty(oCtx.getPath() + "/valueStateText", "");
        },

        /** Consolidate duplicate product entries into one line. */
        _consolidateDuplicates: function () {
            var aItems = this._oViewState.getProperty("/order/items");
            var oMap = {};
            var aOut = [];
            var bConsolidated = false;
            aItems.forEach(function (o) {
                if (!o.ProductID) { aOut.push(o); return; }
                if (oMap[o.ProductID]) {
                    oMap[o.ProductID].Quantity = Number(oMap[o.ProductID].Quantity) + Number(o.Quantity);
                    bConsolidated = true;
                } else {
                    var oCopy = Object.assign({}, o);
                    oMap[o.ProductID] = oCopy;
                    aOut.push(oCopy);
                }
            });
            if (bConsolidated) {
                this._oViewState.setProperty("/order/items", aOut);
                MessageToast.show(this.getResourceBundle().getText("so.validation.duplicateProduct"));
            }
        },

        _validateAndToggleSubmit: function () {
            this._consolidateDuplicates();
            var bEnabled = true;
            var aItems = this._oViewState.getProperty("/order/items");
            var oCustomer = this._oViewState.getProperty("/customer");

            if (!oCustomer) { bEnabled = false; }
            if (!aItems || aItems.length === 0) { bEnabled = false; }
            aItems.forEach(function (o) {
                if (!o.ProductID) { bEnabled = false; }
                var iQty = parseInt(o.Quantity, 10);
                if (!Number.isInteger(iQty) || iQty <= 0) { bEnabled = false; }
                if (iQty > (o.stockAvailable || 0)) { bEnabled = false; }
            });
            this._oViewState.setProperty("/submitEnabled", bEnabled);
        },

        /* ---------------- Live pricing preview (backend action) ---------------- */

        _requestPreview: function () {
            var oCustomer = this._oViewState.getProperty("/customer");
            var aItems = this._oViewState.getProperty("/order/items");
            if (!oCustomer || !aItems || aItems.length === 0) {
                this._oViewState.setProperty("/preview", this._emptyPreview());
                return;
            }
            var bValid = aItems.every(function (o) {
                var iQty = parseInt(o.Quantity, 10);
                return o.ProductID && Number.isInteger(iQty) && iQty > 0 && iQty <= (o.stockAvailable || 0);
            });
            if (!bValid) { this._validateAndToggleSubmit(); return; }

            this._oViewState.setProperty("/busy", true);
            var that = this;
            var oAction = this._oDataModel.bindContext("/calculateOrderPreview(...)");
            oAction.setParameter("customerID", oCustomer.ID);
            oAction.setParameter("orderDate", this._formatDate(this._oViewState.getProperty("/order/OrderDate")));
            oAction.setParameter("items", aItems.map(function (o) {
                return { productID: o.ProductID, quantity: parseInt(o.Quantity, 10), unitPrice: parseFloat(o.UnitPrice) };
            }));
            oAction.execute().then(function () {
                var oResult = oAction.getBoundContext().getObject();
                that._oViewState.setProperty("/preview", oResult);
                that._oViewState.setProperty("/busy", false);
                that._validateAndToggleSubmit();
            }).catch(function (oErr) {
                that._oViewState.setProperty("/busy", false);
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("so.previewFailed"));
            });
        },

        _formatDate: function (oDate) {
            if (!oDate) { return null; }
            if (oDate instanceof Date) { return oDate.toISOString().slice(0, 10); }
            return String(oDate).slice(0, 10);
        },

        /* ---------------- Submit (persist via CAP OData V4) ---------------- */

        onSubmit: function () {
            if (!this._oViewState.getProperty("/submitEnabled")) { return; }
            var oCustomer = this._oViewState.getProperty("/customer");
            var aItems = this._oViewState.getProperty("/order/items");
            var that = this;
            this._oViewState.setProperty("/busy", true);

            // 1. Create the SalesOrders header via the OData v4 list binding
            //    (default group is Auto -> POST is sent automatically).
            var oOrderList = this._oDataModel.bindList("/SalesOrders");
            var oOrderCtx = oOrderList.create({
                Customer_ID: oCustomer.ID,
                OrderDate: this._formatDate(this._oViewState.getProperty("/order/OrderDate")),
                Currency: this._oViewState.getProperty("/order/Currency")
            });

            oOrderCtx.created().then(function () {
                var oOrder = oOrderCtx.getObject();
                // 2. Create the line items.
                var oItemList = that._oDataModel.bindList("/SalesOrderItems");
                var aPromises = aItems.map(function (o) {
                    var oItemCtx = oItemList.create({
                        Order_ID: oOrder.ID,
                        Product_ID: o.ProductID,
                        Quantity: parseInt(o.Quantity, 10),
                        UnitPrice: parseFloat(o.UnitPrice)
                    });
                    return oItemCtx.created();
                });
                return Promise.all(aPromises).then(function () { return oOrder.ID; });
            }).then(function (sOrderId) {
                // 3. Submit via the unbound action (pricing, stock reservation,
                //    approval routing happen server-side).
                var oAction = that._oDataModel.bindContext("/submitOrder(...)");
                oAction.setParameter("orderID", sOrderId);
                return oAction.execute().then(function () {
                    return oAction.getBoundContext().getObject();
                });
            }).then(function (oResult) {
                that._oViewState.setProperty("/busy", false);
                MessageBox.success((oResult && oResult.message) || that.getResourceBundle().getText("so.submitted"), {
                    onClose: function () {
                        // Component router - a plain Controller has no getRouter().
                        that.getOwnerComponent().getRouter().navTo("myOrders");
                    }
                });
            }).catch(function (oErr) {
                that._oViewState.setProperty("/busy", false);
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("so.submitFailed"));
            });
        },

        onCancel: function () {
            this.getOwnerComponent().getRouter().navTo("dashboard");
        }
    });
});
