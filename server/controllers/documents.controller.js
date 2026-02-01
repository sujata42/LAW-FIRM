const pool = require("../db");

/*
|--------------------------------------------------------------------------
| 1. DOCUMENT CENTER (List & Upload)
|--------------------------------------------------------------------------
*/

// List Documents
exports.list = async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT d.id,
             d.title,
             d.document_type,
             d.matter_id,
             COALESCE(MAX(v.version), 'v1') AS latest_version,
             MAX(v.uploaded_at) AS updated_at
      FROM documents d
      LEFT JOIN document_versions v ON v.document_id = d.id
      GROUP BY d.id, d.title, d.document_type, d.matter_id
      ORDER BY updated_at DESC NULLS LAST
    `);

    res.render("documents/index", {
      title: "Document Center",
      documents: rows
    });
  } catch (err) {
    console.error(err);
    res.status(500).send("Failed to load documents");
  }
};


// Show Upload Form with Matters
exports.createForm = async (req, res) => {
  try {
    // 1. Fetch the list of matters from the DB
    const result = await pool.query(`SELECT id, title FROM matters ORDER BY id DESC`);
    
    // 2. Pass the list ('matters') to the view
    res.render("documents/create", {
      title: "Upload Document",
      matters: result.rows 
    });
  } catch (err) {
    console.error(err);
    res.status(500).send("Could not load upload form");
  }
};

// Save New Document
exports.store = async (req, res) => {
  try {
    const { title, document_type, matter_id, tags } = req.body;

    const doc = await pool.query(
      `INSERT INTO documents (title, document_type, matter_id)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [title, document_type, matter_id || null]
    );

    await pool.query(
      `INSERT INTO document_versions (document_id, version)
       VALUES ($1, 'v1')`,
      [doc.rows[0].id]
    );

    if (tags) {
      for (const tag of tags.split(",")) {
        await pool.query(
          `INSERT INTO document_tags (document_id, tag)
           VALUES ($1, $2)`,
          [doc.rows[0].id, tag.trim()]
        );
      }
    }

    res.redirect("/documents");
  } catch (err) {
    console.error(err);
    res.status(500).send("Failed to upload document");
  }
};


/*
|--------------------------------------------------------------------------
| DELETE DOCUMENT
|--------------------------------------------------------------------------
*/
exports.deleteDocument = async (req, res) => {
  try {
    const { documentId } = req.params;

    // This query deletes the document. 
    // Because of "ON DELETE CASCADE" in your SQL, 
    // it will automatically delete all versions and tags too.
    await pool.query("DELETE FROM documents WHERE id = $1", [documentId]);

    res.redirect("/documents");
  } catch (err) {
    console.error(err);
    res.status(500).send("Failed to delete document");
  }
};

// Show Single Document Details
exports.show = async (req, res) => {
  try {
    const { documentId } = req.params;

    // 1. Fetch Document Metadata
    const docResult = await pool.query(
      `SELECT d.*, m.title as matter_title 
       FROM documents d
       LEFT JOIN matters m ON d.matter_id = m.id
       WHERE d.id = $1`,
      [documentId]
    );

    // Handle 404 (Not Found)
    if (docResult.rows.length === 0) {
      return res.status(404).send("Document not found");
    }

    // 2. Fetch Version History
    const versionsResult = await pool.query(
      `SELECT * FROM document_versions 
       WHERE document_id = $1 
       ORDER BY uploaded_at DESC`,
      [documentId]
    );

    // 3. Render the View
    res.render("documents/show", {
      title: docResult.rows[0].title,
      doc: docResult.rows[0],
      versions: versionsResult.rows
    });

  } catch (err) {
    console.error(err);
    res.status(500).send("Error loading document details");
  }
};

/*
|--------------------------------------------------------------------------
| 2. DOCUMENT VERSIONS
|--------------------------------------------------------------------------
*/

exports.createVersion = async (req, res) => {
  try {
    const { documentId } = req.params;

    const last = await pool.query(
      `SELECT version
       FROM document_versions
       WHERE document_id = $1
       ORDER BY uploaded_at DESC
       LIMIT 1`,
      [documentId]
    );

    const current = last.rows[0]?.version || "v1";
    // Simple logic to increment v1 -> v2
    const nextVersion = `v${parseInt(current.replace("v", ""), 10) + 1}`;

    await pool.query(
      `INSERT INTO document_versions (document_id, version)
       VALUES ($1, $2)`,
      [documentId, nextVersion]
    );

    res.json({ success: true, version: nextVersion });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false });
  }
};

/*
|--------------------------------------------------------------------------
| 3. TEMPLATES
|--------------------------------------------------------------------------
*/

exports.templates = async (req, res) => {
  try {
    // Ensure table exists first!
    const { rows } = await pool.query(
      `SELECT id, name, category, created_at
       FROM document_templates
       ORDER BY created_at DESC`
    );

    res.render("documents/templates", {
      title: "Document Templates",
      templates: rows
    });
  } catch (err) {
    console.error(err);
    // Fallback if table missing
    res.render("documents/templates", { 
        title: "Document Templates", 
        templates: [] 
    }); 
  }
};

exports.templateCreateForm = (req, res) => {
  res.render("documents/template-create", {
    title: "Create Template"
  });
};

exports.templateStore = async (req, res) => {
  try {
    const { name, category, content } = req.body;

    await pool.query(
      `INSERT INTO document_templates (name, category, content)
       VALUES ($1, $2, $3)`,
      [name, category, content]
    );

    res.redirect("/documents/templates");
  } catch (err) {
    console.error(err);
    res.status(500).send("Failed to save template");
  }
};

/*
|--------------------------------------------------------------------------
| 4. FILING WORKSPACE
|--------------------------------------------------------------------------
*/

exports.filingWorkspace = (req, res) => {
  const { matterId } = req.params;

  res.render("documents/efile", {
    title: "Filing Workspace",
    matterId
  });
};

exports.saveChecklist = async (req, res) => {
  try {
    const { matterId } = req.params;
    const checklist = req.body;

    await pool.query(
      `INSERT INTO filing_checklist_items (matter_id, data)
       VALUES ($1, $2)
       ON CONFLICT (matter_id)
       DO UPDATE SET data = EXCLUDED.data`,
      [matterId, checklist]
    );

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false });
  }
};

/*
|--------------------------------------------------------------------------
| 7. UPLOAD PLEADING (Directly from Filing Workspace)
|--------------------------------------------------------------------------
*/
exports.uploadPleading = async (req, res) => {
  try {
    const { matterId } = req.params;
    const { title, document_type, tags } = req.body;
    const filePath = req.file ? req.file.path : null;

    // 1. Create Document Entry
    const doc = await pool.query(
      `INSERT INTO documents (title, document_type, matter_id) 
       VALUES ($1, $2, $3) RETURNING id`,
      [title, document_type, matterId]
    );

    // 2. Create Version Entry (With File)
    await pool.query(
      `INSERT INTO document_versions (document_id, version, file_path) 
       VALUES ($1, 'v1', $2)`,
      [doc.rows[0].id, filePath]
    );

    // 3. (Optional) Save Tags if you have a tags table
    // ...

    // 4. Redirect back to the Filing Workspace
    res.redirect(`/filing/${matterId}`);

  } catch (err) {
    console.error("Upload Error:", err);
    res.status(500).send("Failed to upload pleading");
  }
};

/*
|--------------------------------------------------------------------------
| 6. MERGE PACK (Saves Document Order)
|--------------------------------------------------------------------------
*/
exports.saveMergePack = async (req, res) => {
  try {
    const { matterId } = req.params;
    const { documents } = req.body; // Expects: [{ id: 1, order: 1 }, { id: 5, order: 2 }]

    // 1. Get the Main Pack (or create one)
    const packId = await getOrCreateMainPack(matterId);

    // 2. Clear existing links for this pack (to avoid duplicates)
    await pool.query(
      `DELETE FROM filing_pack_documents WHERE pack_id = $1`,
      [packId]
    );

    // 3. Re-insert documents with the new order
    if (documents && documents.length > 0) {
      for (const doc of documents) {
        // Ensure we handle both "id" (from frontend) and "document_id"
        const docId = doc.document_id || doc.id; 
        const sortOrder = doc.order || 0;

        await pool.query(
          `INSERT INTO filing_pack_documents (pack_id, document_id, sort_order)
           VALUES ($1, $2, $3)`,
          [packId, docId, sortOrder]
        );
      }
    }

    res.json({ success: true, message: "Pack order saved" });
  } catch (err) {
    console.error("Merge Pack Error:", err);
    res.status(500).json({ success: false, message: "Failed to save merge pack" });
  }
};

/*
|--------------------------------------------------------------------------
| DOWNLOAD VERSION
|--------------------------------------------------------------------------
*/
exports.downloadVersion = async (req, res) => {
  try {
    const { versionId } = req.params;
    
    // 1. Get the file path from the database
    const result = await pool.query(
      `SELECT file_path FROM document_versions WHERE id = $1`,
      [versionId]
    );

    // 2. Validate
    if (result.rows.length === 0 || !result.rows[0].file_path) {
      return res.status(404).send("File not found");
    }

    // 3. Send the file to the browser
    res.download(result.rows[0].file_path); 
  } catch (err) {
    console.error(err);
    res.status(500).send("Error downloading file");
  }
};