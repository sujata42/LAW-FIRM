const express = require("express");
const router = express.Router();
const controller = require("../controllers/documents.controller");
const multer = require("multer");

/*
|--------------------------------------------------------------------------
| MULTER CONFIG (File Uploads)
|--------------------------------------------------------------------------
*/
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
| 1. STATIC ROUTES (MUST COME FIRST!)
|--------------------------------------------------------------------------
| These are specific pages. If you put them below the dynamic routes, 
| the server will think "templates" is an ID and crash.
*/

// List All Documents
router.get("/", controller.list);

// Templates Routes
router.get("/templates", controller.templates);
router.get("/templates/create", controller.templateCreateForm);
router.post("/templates/create", controller.templateStore);

// Create Document Routes
router.get("/create", controller.createForm);
router.post("/create", upload.single("document_file"), controller.store);

/*
|--------------------------------------------------------------------------
| 2. DYNAMIC ROUTES (MUST COME LAST!)
|--------------------------------------------------------------------------
| These routes use variables like :documentId. They catch "everything else".
*/

// Show Single Document Details
router.get("/:documentId", controller.show);

// Delete Document
router.post("/:documentId/delete", controller.deleteDocument);

// Create New Version
router.post("/:documentId/version", upload.single("document_file"), controller.createVersion);

// Download Version
router.get("/version/:versionId/download", controller.downloadVersion);

module.exports = router;