const express = require("express");
const router = express.Router();
const controller = require("../controllers/filing.controller");
const multer = require("multer"); // 1. Import Multer

// 2. Configure Multer (Same as documents.routes.js)
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "public/uploads/");
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + "-" + file.originalname);
  },
});
const upload = multer({ storage: storage });

/*
|--------------------------------------------------------------------------
| FILING ROUTES
|--------------------------------------------------------------------------
*/
// 1. Workspace Dashboard (The UI)
router.get("/:matterId", controller.workspace);

// 2. Upload Pleadings (Fixes "Upload" tab)
router.post("/:matterId/upload", upload.single("document_file"), controller.uploadPleading);

// 3. Merge Pack (Fixes "Merge Pack" tab)
router.post("/:matterId/merge", controller.saveMergePack);

// 4. Checklist (Fixes "Filing Review" tab)
router.post("/:matterId/checklist", controller.updateChecklist);

// NEW: Mark as Ready
router.post("/:matterId/mark-ready", controller.markReady);

// UPDATED: Export (Uses API response now, not direct download)
router.post("/pack/:packId/export", controller.exportPack);

// 5. Pack Management
router.post("/:matterId/pack", controller.createPack);

// 6. Sub-Features (Fixes Indexing, Signatories, Oath tabs)
router.post("/:matterId/indexing", controller.saveIndexing);
router.post("/:matterId/signatories", controller.saveSignatories);
router.post("/:matterId/oath", controller.saveOath);

module.exports = router;