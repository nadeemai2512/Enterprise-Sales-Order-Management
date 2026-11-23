sap.ui.define([
    "blueeyes/sales/salesorder/ui/controller/Approval.controller"
], function (ApprovalController) {
    "use strict";

    /**
     * Level 2 (Finance Director) inbox. Reuses the whole Approval controller
     * flow; only the route, the pending status and the approval level differ.
     */
    return ApprovalController.extend("blueeyes.sales.salesorder.ui.controller.ApprovalL2", {

        _sRoute: "l2inbox",
        _sStatus: "PENDING_L2",
        _nLevel: 2
    });
});
