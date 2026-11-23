sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/core/Fragment",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Controller, JSONModel, Filter, FilterOperator, Fragment, MessageBox, MessageToast) {
    "use strict";

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Product", {

        /** Explicit update group declared in manifest groupProperties. */
        _sUpdateGroup: "changes",

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this._oUser = this.getOwnerComponent().getModel("user");
            this.getView().setModel(new JSONModel({ busy: false }), "filter");
            this.getOwnerComponent().getRouter().getRoute("products")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refreshList();
        },

        _refreshList: function () {
            var oBinding = this.byId("productTable").getBinding("items");
            if (oBinding) { oBinding.refresh(); }
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        _submitChanges: function () {
            return this._oDataModel.submitBatch(this._sUpdateGroup);
        },

        _rollbackChanges: function () {
            try { this._oDataModel.resetChanges([this._sUpdateGroup]); } catch (e) { /* noop */ }
        },

        onSearch: function (oEvent) {
            var sQuery = oEvent.getParameter("newValue");
            var oBinding = this.byId("productTable").getBinding("items");
            if (sQuery) {
                oBinding.filter([new Filter({
                    filters: [
                        new Filter("Name", FilterOperator.Contains, sQuery),
                        new Filter("ProductCode", FilterOperator.Contains, sQuery)
                    ],
                    and: false
                })]);
            } else {
                oBinding.filter([]);
            }
        },

        onRefresh: function () {
            this._refreshList();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        },

        /* ----------------------------- Create product ----------------------------- */

        onCreate: function () {
            var that = this;
            this._oNewModel = new JSONModel({
                ProductCode: "", Name: "", Description: "", BasePrice: 0,
                Currency: "USD", UoM: "EA", StockAvailable: 0, LowStockThreshold: 10,
                MaxDiscountAllowed: 10, IsActive: true
            });
            if (!this._oCreateDialog) {
                Fragment.load({
                    name: "blueeyes.sales.salesorder.ui.fragment.ProductCreate",
                    controller: this
                }).then(function (oDialog) {
                    that._oCreateDialog = oDialog;
                    that.getView().addDependent(oDialog);
                    oDialog.setModel(that._oNewModel, "newProduct");
                    oDialog.open();
                });
            } else {
                this._oCreateDialog.setModel(this._oNewModel, "newProduct");
                this._oCreateDialog.open();
            }
        },

        onCreateConfirm: function () {
            var oData = this._oNewModel.getData();
            if (!oData.ProductCode || !oData.Name) {
                MessageBox.error(this.getResourceBundle().getText("prod.codeNameRequired"));
                return;
            }
            var that = this;
            var oList = this.byId("productTable").getBinding("items");
            var oNewCtx = oList.create({
                ProductCode: oData.ProductCode,
                Name: oData.Name,
                Description: oData.Description,
                BasePrice: Number(oData.BasePrice) || 0,
                Currency: oData.Currency,
                UoM: oData.UoM,
                StockAvailable: Number(oData.StockAvailable) || 0,
                LowStockThreshold: Number(oData.LowStockThreshold) || 0,
                MaxDiscountAllowed: Number(oData.MaxDiscountAllowed) || 0,
                IsActive: !!oData.IsActive
            });
            this._submitChanges().then(function () {
                return oNewCtx.created();
            }).then(function () {
                that._oCreateDialog.close();
                that._refreshList();
                MessageToast.show(that.getResourceBundle().getText("prod.created"));
            }).catch(function (oErr) {
                that._rollbackChanges();
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("common.saveFailed"));
            });
        },

        onCreateCancel: function () {
            if (this._oCreateDialog) { this._oCreateDialog.close(); }
        },

        /* ----------------------------- Delete product ----------------------------- */

        onDelete: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext("odata");
            var sName = oCtx.getProperty("Name");
            var that = this;
            MessageBox.confirm(this.getResourceBundle().getText("common.confirmDelete") + " (" + sName + ")", {
                title: this.getResourceBundle().getText("common.delete"),
                onClose: function (sAction) {
                    if (sAction !== MessageBox.Action.OK) { return; }
                    oCtx.delete(that._sUpdateGroup);
                    that._submitChanges().then(function () {
                        that._refreshList();
                        MessageToast.show(that.getResourceBundle().getText("common.deleteSuccess"));
                    }).catch(function (oErr) {
                        that._rollbackChanges();
                        MessageBox.error((oErr && oErr.message) ? oErr.message
                            : that.getResourceBundle().getText("common.deleteFailed"));
                    });
                }
            });
        },

        /* ----------------------------- Update product ----------------------------- */

        onToggleActive: function (oEvent) {
            if (!this._oUser.getProperty("/roles/Admin")) {
                MessageBox.error(this.getResourceBundle().getText("prod.adminOnly"));
                return;
            }
            var oCtx = oEvent.getSource().getBindingContext("odata");
            var bNew = !oCtx.getProperty("IsActive");
            var that = this;
            oCtx.setProperty("IsActive", bNew);
            this._submitChanges().then(function () {
                MessageToast.show(bNew
                    ? that.getResourceBundle().getText("prod.activated")
                    : that.getResourceBundle().getText("prod.deactivated"));
                that._refreshList();
            }).catch(function (oErr) {
                that._rollbackChanges();
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("common.saveFailed"));
            });
        },

        onAdjustStock: function (oEvent) {
            if (!this._oUser.getProperty("/roles/Admin")) {
                MessageBox.error(this.getResourceBundle().getText("prod.adminOnly"));
                return;
            }
            var oCtx = oEvent.getSource().getBindingContext("odata");
            var sName = oCtx.getProperty("Name");
            var that = this;
            MessageBox.prompt(this.getResourceBundle().getText("prod.adjustPrompt", [sName]), {
                title: this.getResourceBundle().getText("prod.adjustStock"),
                onClose: function (sAction, sValue) {
                    if (sAction !== MessageBox.Action.OK) { return; }
                    var iNew = parseInt(sValue, 10);
                    if (!Number.isInteger(iNew) || iNew < 0) {
                        MessageBox.error(that.getResourceBundle().getText("prod.adjustInvalid"));
                        return;
                    }
                    oCtx.setProperty("StockAvailable", iNew);
                    that._submitChanges().then(function () {
                        MessageToast.show(that.getResourceBundle().getText("prod.stockUpdated"));
                        that._refreshList();
                    }).catch(function (oErr) {
                        that._rollbackChanges();
                        MessageBox.error((oErr && oErr.message) ? oErr.message
                            : that.getResourceBundle().getText("common.saveFailed"));
                    });
                }
            });
        }
    });
});
