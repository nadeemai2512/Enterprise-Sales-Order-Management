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

    return Controller.extend("blueeyes.sales.salesorder.ui.controller.Customer", {

        /** Explicit update group declared in manifest groupProperties. */
        _sUpdateGroup: "changes",

        onInit: function () {
            this._oDataModel = this.getOwnerComponent().getODataModel();
            this._oUser = this.getOwnerComponent().getModel("user");
            this.getView().setModel(new JSONModel({ busy: false }), "filter");
            this.getOwnerComponent().getRouter().getRoute("customers")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        _onRouteMatched: function () {
            this._refreshList();
        },

        _refreshList: function () {
            var oBinding = this.byId("customerTable").getBinding("items");
            if (oBinding) { oBinding.refresh(); }
        },

        getResourceBundle: function () {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle();
        },

        /** OData v4 submitBatch - resolves on success, rejects with the server error. */
        _submitChanges: function () {
            return this._oDataModel.submitBatch(this._sUpdateGroup);
        },

        _rollbackChanges: function () {
            try { this._oDataModel.resetChanges([this._sUpdateGroup]); } catch (e) { /* noop */ }
        },

        onSearch: function (oEvent) {
            var sQuery = oEvent.getParameter("newValue");
            var oBinding = this.byId("customerTable").getBinding("items");
            oBinding.filter(sQuery ? [new Filter("Name", FilterOperator.Contains, sQuery)] : []);
        },

        onRefresh: function () {
            this._refreshList();
            MessageToast.show(this.getResourceBundle().getText("common.refresh"));
        },

        /* --------------------- Create / edit customer --------------------- */

        _openCustomerDialog: function (oData) {
            var that = this;
            this._oNewModel = new JSONModel(oData);
            if (!this._oCreateDialog) {
                Fragment.load({
                    name: "blueeyes.sales.salesorder.ui.fragment.CustomerCreate",
                    controller: this
                }).then(function (oDialog) {
                    that._oCreateDialog = oDialog;
                    that.getView().addDependent(oDialog);
                    oDialog.setModel(that._oNewModel, "newCustomer");
                    oDialog.open();
                });
            } else {
                this._oCreateDialog.setModel(this._oNewModel, "newCustomer");
                this._oCreateDialog.open();
            }
        },

        onCreate: function () {
            this._bEditMode = false;
            this._openCustomerDialog({
                Name: "", CustomerTier: "STANDARD", RiskCategory: "LOW",
                CreditLimit: 0, CurrentExposure: 0, S4CustomerID: "",
                Email: "", Phone: "", City: "", Country: "US", IsBlocked: false
            });
        },

        onEdit: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext("odata");
            var o = oCtx.getObject();
            this._bEditMode = true;
            this._sEditId = o.ID;
            this._openCustomerDialog({
                Name: o.Name || "", CustomerTier: o.CustomerTier || "STANDARD",
                RiskCategory: o.RiskCategory || "LOW",
                CreditLimit: Number(o.CreditLimit) || 0,
                CurrentExposure: Number(o.CurrentExposure) || 0,
                S4CustomerID: o.S4CustomerID || "",
                Email: o.Email || "", Phone: o.Phone || "",
                City: o.City || "", Country: o.Country || "US",
                IsBlocked: !!o.IsBlocked
            });
        },

        onTierSelect: function (oEvent) {
            var sKey = oEvent.getParameter("selectedItem").getKey();
            this._oNewModel.setProperty("/CustomerTier", sKey);
        },

        onRiskSelect: function (oEvent) {
            var sKey = oEvent.getParameter("selectedItem").getKey();
            this._oNewModel.setProperty("/RiskCategory", sKey);
        },

        onCreateConfirm: function () {
            var oData = this._oNewModel.getData();
            if (!oData.Name || String(oData.Name).trim() === "") {
                MessageBox.error(this.getResourceBundle().getText("cust.nameRequired"));
                return;
            }
            var that = this;
            if (this._bEditMode) {
                // PATCH the existing customer (queued in the changes group).
                var oEditBinding = this._oDataModel.bindContext(
                    "/Customers(" + this._sEditId + ")", undefined,
                    { $$updateGroupId: this._sUpdateGroup });
                oEditBinding.requestObject().then(function () {
                    var oCtx = oEditBinding.getBoundContext();
                    oCtx.setProperty("Name", oData.Name);
                    oCtx.setProperty("CustomerTier", oData.CustomerTier);
                    oCtx.setProperty("RiskCategory", oData.RiskCategory);
                    oCtx.setProperty("CreditLimit", Number(oData.CreditLimit) || 0);
                    oCtx.setProperty("S4CustomerID", oData.S4CustomerID);
                    oCtx.setProperty("Email", oData.Email);
                    oCtx.setProperty("Phone", oData.Phone);
                    oCtx.setProperty("City", oData.City);
                    oCtx.setProperty("Country", oData.Country);
                    oCtx.setProperty("IsBlocked", !!oData.IsBlocked);
                    return that._submitChanges();
                }).then(function () {
                    that._oCreateDialog.close();
                    that._refreshList();
                    MessageToast.show(that.getResourceBundle().getText("common.saveSuccess"));
                }).catch(function (oErr) {
                    that._rollbackChanges();
                    MessageBox.error((oErr && oErr.message) ? oErr.message
                        : that.getResourceBundle().getText("common.saveFailed"));
                });
            } else {
                // POST a new customer via the table list binding (its
                // $$updateGroupId is 'changes'); created() resolves once
                // submitBatch has confirmed the server response.
                var oList = this.byId("customerTable").getBinding("items");
                var oNewCtx = oList.create({
                    Name: oData.Name,
                    CustomerTier: oData.CustomerTier,
                    RiskCategory: oData.RiskCategory,
                    CreditLimit: Number(oData.CreditLimit) || 0,
                    CurrentExposure: Number(oData.CurrentExposure) || 0,
                    S4CustomerID: oData.S4CustomerID,
                    Email: oData.Email,
                    Phone: oData.Phone,
                    City: oData.City,
                    Country: oData.Country,
                    IsBlocked: !!oData.IsBlocked
                });
                this._submitChanges().then(function () {
                    return oNewCtx.created();
                }).then(function () {
                    that._oCreateDialog.close();
                    that._refreshList();
                    MessageToast.show(that.getResourceBundle().getText("cust.created"));
                }).catch(function (oErr) {
                    that._rollbackChanges();
                    MessageBox.error((oErr && oErr.message) ? oErr.message
                        : that.getResourceBundle().getText("common.saveFailed"));
                });
            }
        },

        onCreateCancel: function () {
            if (this._oCreateDialog) { this._oCreateDialog.close(); }
            this._rollbackChanges();
        },

        /* ----------------------------- Delete customer ----------------------------- */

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

        /* ----------------------------- Toggle blocked ----------------------------- */

        onToggleBlock: function (oEvent) {
            if (!this._oUser.getProperty("/roles/Admin")) {
                MessageBox.error(this.getResourceBundle().getText("cust.adminOnly"));
                return;
            }
            var oCtx = oEvent.getSource().getBindingContext("odata");
            var bNew = !oCtx.getProperty("IsBlocked");
            var that = this;
            // Two-way property change queued in the changes group, then submitted.
            oCtx.setProperty("IsBlocked", bNew);
            this._submitChanges().then(function () {
                MessageToast.show(bNew
                    ? that.getResourceBundle().getText("cust.blocked")
                    : that.getResourceBundle().getText("cust.unblocked"));
                that._refreshList();
            }).catch(function (oErr) {
                that._rollbackChanges();
                MessageBox.error((oErr && oErr.message) ? oErr.message
                    : that.getResourceBundle().getText("common.saveFailed"));
            });
        },

        /* ----------------------------- Credit summary ----------------------------- */

        onCreditSummary: function (oEvent) {
            var sId = oEvent.getSource().getBindingContext("odata").getProperty("ID");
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
