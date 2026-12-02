/* =============================================================================
   ERP - PROJECT SITE ADDRESS AND POINT OF CONTACT (additive, idempotent)
   The construction/delivery site for a project, plus who to call there.
   ========================================================================== */

IF COL_LENGTH(N'project.Projects', N'SiteAddress') IS NULL
    ALTER TABLE project.Projects ADD SiteAddress NVARCHAR(500) NULL;
GO
IF COL_LENGTH(N'project.Projects', N'SitePocName') IS NULL
    ALTER TABLE project.Projects ADD SitePocName NVARCHAR(150) NULL;
GO
IF COL_LENGTH(N'project.Projects', N'SitePocPhone') IS NULL
    ALTER TABLE project.Projects ADD SitePocPhone NVARCHAR(30) NULL;
GO
IF COL_LENGTH(N'project.Projects', N'SitePocEmail') IS NULL
    ALTER TABLE project.Projects ADD SitePocEmail NVARCHAR(254) NULL;
GO
