const pool = require("../db");
const { PDFDocument } = require('pdf-lib');
const fs = require('fs');
const path = require('path');

/* HELPER: Get Main Pack ID */
async function getOrCreateMainPack(matterId) {
  const existing = await pool.query(`SELECT id FROM filing_packs WHERE matter_id=$1 ORDER BY id ASC LIMIT 1`, [matterId]);
  if (existing.rows.length) return existing.rows[0].id;
  const created = await pool.query(`INSERT INTO filing_packs (matter_id, name, pack_type) VALUES ($1, 'Main Bundle', 'Main Filing') RETURNING id`, [matterId]);
  return created.rows[0].id;
}

/* 1. WORKSPACE DASHBOARD */
exports.workspace = async (req, res) => {
  try {
    const { matterId } = req.params;
    const selectedPackId = req.query.packId; 

    // A. Checklist
    let checklist = await pool.query(`SELECT * FROM filing_checklists WHERE matter_id = $1`, [matterId]);
    if (checklist.rows.length === 0) {
       checklist = await pool.query(`INSERT INTO filing_checklists (matter_id) VALUES ($1) RETURNING *`, [matterId]);
    }

    // B. Packs
    const packs = await pool.query(`SELECT * FROM filing_packs WHERE matter_id = $1 ORDER BY created_at DESC`, [matterId]);
    
    // Determine active pack
    let currentPack = null;
    if(packs.rows.length > 0) {
        if(selectedPackId) {
            currentPack = packs.rows.find(p => p.id == selectedPackId) || packs.rows[0];
        } else {
            currentPack = packs.rows[0];
        }
    }

    // C. Documents
    const docs = await pool.query(`SELECT id, title, document_type FROM documents WHERE matter_id = $1 ORDER BY created_at DESC`, [matterId]);

    // D. Export History
    const exportRes = await pool.query(`
    SELECT j.*, p.name AS pack_name
    FROM filing_export_jobs j
    JOIN filing_packs p ON j.filing_pack_id = p.id
    WHERE j.filing_pack_id = $1
    ORDER BY j.created_at DESC
`, [currentPack.id]);


    res.render("documents/efile", {
      title: `Filing Workspace`,
      matterId,
      checklist: checklist.rows[0],
      packs: packs.rows,
      currentPack, 
      documents: docs.rows,
      exportHistory: exports 
    });
  } catch (err) { console.error(err); res.status(500).send("Error loading workspace"); }
};

/* 2. MARK READY (Strict Validation) */
exports.markReady = async (req, res) => {
    try {
        const { matterId } = req.params;
        const check = await pool.query(`SELECT * FROM filing_checklists WHERE matter_id = $1`, [matterId]);
        const r = check.rows[0];
        
        const isComplete = r.parties_completed && r.facts_completed && r.case_details_completed && 
                           r.pleadings_uploaded && r.pack_merged && r.indexing_done && 
                           r.signatories_assigned && r.oath_uploaded && r.final_review_approved;

        if(!isComplete) {
             return res.status(400).json({ success: false, message: "Checklist is incomplete. Complete all 9 steps." });
        }

        await pool.query(`UPDATE filing_checklists SET status = 'Ready to File' WHERE matter_id = $1`, [matterId]);
        res.json({ success: true });
    } catch (err) { console.error(err); res.status(500).json({ success: false, message: "Database error" }); }
};

/* 3. EXPORT PACK (Fixed fileName & Empty Check) */
exports.exportPack = async (req, res) => {
    try {
        const { packId } = req.params;
        const userId = req.user ? req.user.id : 1; 

        // Check for empty pack
        const docCheck = await pool.query(`SELECT COUNT(*) FROM filing_pack_documents WHERE pack_id = $1`, [packId]);
        if(parseInt(docCheck.rows[0].count) === 0) {
            return res.status(400).json({ success: false, message: "Validation Failed: No documents selected in this pack. Please go to 'Merge Pack' tab and save order." });
        }

        // Generate PDF
        const result = await pool.query(`
            SELECT dv.file_path, d.title 
            FROM filing_pack_documents fpd
            JOIN document_versions dv ON fpd.document_id = dv.document_id
            JOIN documents d ON d.id = fpd.document_id
            WHERE fpd.pack_id = $1
            ORDER BY fpd.sort_order ASC
        `, [packId]);

        const mergedPdf = await PDFDocument.create();
        for (const row of result.rows) {
            if (row.file_path) {
                const cleanDbPath = row.file_path.replace(/^(\\ | \/)/, ''); 
                const absolutePath = path.resolve(__dirname, '../../', cleanDbPath);
                if (fs.existsSync(absolutePath) && absolutePath.toLowerCase().endsWith('.pdf')) {
                    const pdfBytes = fs.readFileSync(absolutePath);
                    const pdf = await PDFDocument.load(pdfBytes);
                    const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
                    copiedPages.forEach((page) => mergedPdf.addPage(page));
                } else {
                    const page = mergedPdf.addPage();
                    page.drawText(`Skipped non-PDF: ${row.title}`, { x: 50, y: 700 });
                }
            }
        }

        const pdfBuffer = await mergedPdf.save();
        
        // Fix: Define fileName
        const fileName = `Filing_Pack_${packId}_${Date.now()}.pdf`; 
        const exportDir = path.join(__dirname, '../../public/exports');
        if (!fs.existsSync(exportDir)){ fs.mkdirSync(exportDir, { recursive: true }); }
        fs.writeFileSync(path.join(exportDir, fileName), pdfBuffer);
        
        const fileUrl = `/exports/${fileName}`; 
        await pool.query(
            `INSERT INTO filing_export_jobs (pack_id, status, file_path, created_by) VALUES ($1, 'Ready', $2, $3)`,
            [packId, fileUrl, userId]
        );

        res.json({ success: true, message: "Export generated successfully", url: fileUrl });

    } catch (err) {
        console.error("Export Error:", err);
        res.status(500).json({ success: false, message: err.message });
    }
};

/* 4. SAVE MERGE PACK (Fixed: Respects Selected Pack) */
exports.saveMergePack = async (req, res) => {
    try {
        const { matterId } = req.params;
        const { documents, pack_id } = req.body; 

        // Use sent pack_id, or fallback to Main Pack
        let targetPackId = pack_id;
        if (!targetPackId || targetPackId === "") {
             const existing = await pool.query(`SELECT id FROM filing_packs WHERE matter_id=$1 ORDER BY id ASC LIMIT 1`, [matterId]);
             if (existing.rows.length) targetPackId = existing.rows[0].id;
        }

        if (!targetPackId) return res.status(400).json({ success: false, message: "No pack found." });

        await pool.query(`DELETE FROM filing_pack_documents WHERE pack_id = $1`, [targetPackId]);
        if (documents && documents.length > 0) {
            for (const doc of documents) {
                const docId = doc.id || doc.document_id; 
                await pool.query(`INSERT INTO filing_pack_documents (pack_id, document_id, sort_order) VALUES ($1, $2, $3)`, [targetPackId, docId, doc.order]);
            }
        }
        res.json({ success: true });
    } catch (err) { console.error(err); res.status(500).json({ success: false }); }
};

/* 5. CREATE PACK */
exports.createPack = async (req, res) => {
    try {
        const { matterId } = req.params;
        const { name, pack_type, selected_docs } = req.body;
        const newPack = await pool.query(`INSERT INTO filing_packs (matter_id, name, pack_type) VALUES ($1, $2, $3) RETURNING id`, [matterId, name, pack_type]);
        const packId = newPack.rows[0].id;
        
        if (selected_docs) {
            const docIds = Array.isArray(selected_docs) ? selected_docs : [selected_docs];
            let order = 1;
            for (const docId of docIds) { await pool.query(`INSERT INTO filing_pack_documents (pack_id, document_id, sort_order) VALUES ($1, $2, $3)`, [packId, docId, order++]); }
        }
        res.redirect(`/filing/${matterId}?packId=${packId}`); // Redirect to new pack
    } catch (err) { console.error(err); res.status(500).send("Failed to create pack"); }
};

/* Standard Helpers (Unchanged) */
exports.uploadPleading = async (req, res) => {
    try {
        const { matterId } = req.params;
        const { title, document_type } = req.body;
        const filePath = req.file ? req.file.path : null;
        const doc = await pool.query(`INSERT INTO documents (title, document_type, matter_id) VALUES ($1, $2, $3) RETURNING id`, [title, document_type, matterId]);
        await pool.query(`INSERT INTO document_versions (document_id, version, file_path) VALUES ($1, 'v1', $2)`, [doc.rows[0].id, filePath]);
        res.redirect(`/filing/${matterId}`);
    } catch (err) { console.error(err); res.status(500).send("Upload failed"); }
};
exports.saveIndexing = async (req, res) => {
    try {
        const { matterId } = req.params;
        const { items } = req.body;
        const packId = await getOrCreateMainPack(matterId); // Note: Indexing currently defaults to Main Pack per requirements
        await pool.query(`DELETE FROM filing_index_items WHERE filing_pack_id = $1`, [packId]);
        for (const i of items) { await pool.query(`INSERT INTO filing_index_items (filing_pack_id, title, page_from, page_to) VALUES ($1, $2, $3, $4)`, [packId, i.title, i.from, i.to]); }
        res.json({ success: true });
    } catch (err) { console.error(err); res.status(500).json({ success: false }); }
};
exports.saveSignatories = async (req, res) => {
    try {
        const { matterId } = req.params;
        const { signatories } = req.body;
        const packId = await getOrCreateMainPack(matterId);
        await pool.query(`DELETE FROM filing_signatories WHERE filing_pack_id = $1`, [packId]);
        for (const s of signatories) { await pool.query(`INSERT INTO filing_signatories (filing_pack_id, role, name, method) VALUES ($1, $2, $3, $4)`, [packId, s.role, s.name, s.method]); }
        res.json({ success: true });
    } catch (err) { console.error(err); res.status(500).json({ success: false }); }
};
exports.saveOath = async (req, res) => {
    try {
        const { matterId } = req.params;
        const { oath_date, notes } = req.body;
        const packId = await getOrCreateMainPack(matterId);
        await pool.query(`DELETE FROM filing_oaths WHERE filing_pack_id = $1`, [packId]);
        await pool.query(`INSERT INTO filing_oaths (filing_pack_id, oath_date, notes) VALUES ($1, $2, $3)`, [packId, oath_date, notes]);
        res.json({ success: true });
    } catch (err) { console.error(err); res.status(500).json({ success: false }); }
};
exports.updateChecklist = async (req, res) => {
    try {
        const { matterId } = req.params;
        const { parties_completed, facts_completed, case_details_completed, pleadings_uploaded, pack_merged, indexing_done, signatories_assigned, oath_uploaded, final_review_approved, status } = req.body;
        await pool.query(`UPDATE filing_checklists SET parties_completed=$1, facts_completed=$2, case_details_completed=$3, pleadings_uploaded=$4, pack_merged=$5, indexing_done=$6, signatories_assigned=$7, oath_uploaded=$8, final_review_approved=$9, status=$10 WHERE matter_id=$11`, [!!parties_completed, !!facts_completed, !!case_details_completed, !!pleadings_uploaded, !!pack_merged, !!indexing_done, !!signatories_assigned, !!oath_uploaded, !!final_review_approved, status, matterId]);
        res.redirect(`/filing/${matterId}`);
    } catch (err) { console.error(err); res.status(500).send("Checklist failed"); }
};