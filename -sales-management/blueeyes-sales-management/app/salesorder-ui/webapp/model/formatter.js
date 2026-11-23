sap.ui.define([], function () {
    "use strict";

    /**
     * Shared formatters for status codes, risk categories, credit utilization
     * and money/date rendering. All inputs come from the CAP backend; the
     * functions only map codes to display values / states.
     */
    var aStatusOrder = [
        "DRAFT", "PENDING_L1", "PENDING_L2", "APPROVED", "REJECTED", "SYNCED_S4", "SYNC_FAILED"
    ];

    return {

        /** Status code -> translated label. */
        statusText: function (sStatus) {
            if (!sStatus) { return ""; }
            var oBundle = this.getOwnerComponent().getModel("i18n").getResourceBundle();
            var sText = oBundle.getText("status." + sStatus);
            return (sText && sText.indexOf("status.") !== 0) ? sText : sStatus;
        },

        /** Status code -> ObjectStatus state. */
        statusState: function (sStatus) {
            switch (sStatus) {
                case "SYNCED_S4": return "Success";
                case "APPROVED": return "Success";
                case "REJECTED": return "Error";
                case "SYNC_FAILED": return "Error";
                case "PENDING_L1": return "Warning";
                case "PENDING_L2": return "Warning";
                case "DRAFT": return "None";
                default: return "None";
            }
        },

        /** Risk category -> ObjectStatus state. */
        riskState: function (sRisk) {
            switch (sRisk) {
                case "HIGH": return "Error";
                case "MEDIUM": return "Warning";
                case "LOW": return "Success";
                default: return "None";
            }
        },

        /** Credit utilization percentage -> ObjectStatus state. */
        utilizationState: function (nPct) {
            var n = Number(nPct) || 0;
            if (n > 100) { return "Error"; }
            if (n > 80) { return "Warning"; }
            return "Success";
        },

        /** Compute the credit utilization percentage from backend values. */
        utilizationPct: function (nExposure, nLimit) {
            var nLimit = Number(nLimit) || 0;
            if (nLimit <= 0) { return 0; }
            return Math.round(((Number(nExposure) || 0) / nLimit) * 10000) / 100;
        },

        /** Remaining credit = max(0, limit - exposure). */
        remainingCredit: function (nLimit, nExposure) {
            var n = (Number(nLimit) || 0) - (Number(nExposure) || 0);
            return n > 0 ? Math.round(n * 100) / 100 : 0;
        },

        /** ISO date string (backend) -> short local date for display. */
        formatDate: function (sIso) {
            if (!sIso) { return ""; }
            var oDate = (sIso instanceof Date) ? sIso : new Date(sIso);
            if (isNaN(oDate.getTime())) { return String(sIso); }
            return oDate.getFullYear() + "-" +
                String(oDate.getMonth() + 1).padStart(2, "0") + "-" +
                String(oDate.getDate()).padStart(2, "0");
        },

        /** ISO timestamp -> yyyy-MM-dd HH:mm. */
        formatTimestamp: function (sIso) {
            if (!sIso) { return ""; }
            var oDate = (sIso instanceof Date) ? sIso : new Date(sIso);
            if (isNaN(oDate.getTime())) { return String(sIso); }
            return this.formatDate(sIso) + " " +
                String(oDate.getHours()).padStart(2, "0") + ":" +
                String(oDate.getMinutes()).padStart(2, "0");
        },

        /** Amount + currency -> "1,234.56 USD". */
        money: function (nAmount, sCurrency) {
            var n = Number(nAmount);
            if (n === undefined || n === null || isNaN(n)) { return ""; }
            var s = n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            return s + " " + (sCurrency || "USD");
        },

        /** Order status -> sort rank (for "recent orders" ordering). */
        statusRank: function (sStatus) {
            var i = aStatusOrder.indexOf(sStatus);
            return i < 0 ? 99 : i;
        }
    };
});
