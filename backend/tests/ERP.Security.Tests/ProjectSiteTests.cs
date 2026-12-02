using ERP.Application.Abstractions;
using ERP.Application.Projects;
using ERP.Domain.Entities;
using ERP.Shared.Exceptions;
using Moq;
using Xunit;

namespace ERP.Security.Tests;

public sealed class ProjectSiteTests
{
    private static (ProjectService Service, Project Project, Mock<IUnitOfWork> Unit) Build(bool archived = false)
    {
        var organizationId = Guid.NewGuid();
        var project = new Project
        {
            Id = Guid.NewGuid(), Name = "North Campus", IsArchived = archived,
            SiteAddress = "Old address", SitePocName = "Old contact", RowVersion = new byte[] { 0, 0, 0, 0, 0, 0, 0, 2 }
        };
        var projects = new Mock<IProjectRepository>();
        projects.Setup(repository => repository.GetByIdAsync(organizationId, project.Id, true, It.IsAny<CancellationToken>())).ReturnsAsync(project);
        var unit = new Mock<IUnitOfWork>();
        unit.Setup(u => u.ExecuteInTransactionAsync(It.IsAny<Func<CancellationToken, Task>>(), It.IsAny<CancellationToken>()))
            .Returns((Func<CancellationToken, Task> action, CancellationToken token) => action(token));
        var tenant = new Mock<ITenantContext>();
        tenant.SetupGet(context => context.OrganizationId).Returns(organizationId);
        var service = new ProjectService(projects.Object, Mock.Of<IClientRepository>(), Mock.Of<IUserRepository>(),
            Mock.Of<IProjectStatusRepository>(), Mock.Of<IProjectPriorityRepository>(), tenant.Object, unit.Object,
            Mock.Of<IAuditWriter>(), Mock.Of<IOutboxWriter>(), Mock.Of<IClock>());
        return (service, project, unit);
    }

    [Fact]
    public async Task SiteUpdateTrimsTextClearsBlanksAndLeavesTheRestOfTheProjectAlone()
    {
        var (service, project, unit) = Build();

        var result = await service.UpdateSiteAsync(project.Id, new UpdateProjectSiteRequest
        {
            SiteAddress = "  Plot 4, Industrial Estate  ", SitePocName = "   ", SitePocPhone = " +91 98765 43210 ", SitePocEmail = null
        });

        Assert.Equal("Plot 4, Industrial Estate", result.SiteAddress);
        Assert.Null(result.SitePocName);
        Assert.Equal("+91 98765 43210", result.SitePocPhone);
        Assert.Null(result.SitePocEmail);
        Assert.Equal("North Campus", project.Name);
        unit.Verify(u => u.ExecuteInTransactionAsync(It.IsAny<Func<CancellationToken, Task>>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task GeneralProjectEditDoesNotWipeTheSiteDetails()
    {
        var (service, project, _) = Build();

        await service.UpdateAsync(project.Id, new UpdateProjectRequest { Name = "Renamed" });

        Assert.Equal("Renamed", project.Name);
        Assert.Equal("Old address", project.SiteAddress);
        Assert.Equal("Old contact", project.SitePocName);
    }

    [Fact]
    public async Task ArchivedProjectSiteCannotBeChanged()
    {
        var (service, project, _) = Build(archived: true);

        await Assert.ThrowsAsync<ConflictException>(() => service.UpdateSiteAsync(project.Id, new UpdateProjectSiteRequest { SiteAddress = "New" }));
        Assert.Equal("Old address", project.SiteAddress);
    }

    [Theory]
    [InlineData("not-an-email", false)]
    [InlineData("site.contact@example.test", true)]
    [InlineData(null, true)]
    [InlineData("", true)]
    public void ContactEmailMustLookLikeAnEmailWhenGiven(string? email, bool valid)
    {
        var result = new UpdateProjectSiteRequestValidator().Validate(new UpdateProjectSiteRequest { SitePocEmail = email });
        Assert.Equal(valid, result.IsValid);
    }

    [Fact]
    public void SiteFieldsHaveLengthLimitsMatchingTheDatabase()
    {
        var validator = new UpdateProjectSiteRequestValidator();
        Assert.True(validator.Validate(new UpdateProjectSiteRequest { SiteAddress = new string('a', 500), SitePocName = new string('n', 150), SitePocPhone = new string('1', 30) }).IsValid);
        Assert.False(validator.Validate(new UpdateProjectSiteRequest { SiteAddress = new string('a', 501) }).IsValid);
        Assert.False(validator.Validate(new UpdateProjectSiteRequest { SitePocName = new string('n', 151) }).IsValid);
        Assert.False(validator.Validate(new UpdateProjectSiteRequest { SitePocPhone = new string('1', 31) }).IsValid);
    }
}
