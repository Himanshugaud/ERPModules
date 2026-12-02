using FluentValidation;

namespace ERP.Application.Projects;

internal static class SiteRules
{
    public static void Apply<T>(AbstractValidator<T> validator,
        System.Linq.Expressions.Expression<Func<T, string?>> address,
        System.Linq.Expressions.Expression<Func<T, string?>> pocName,
        System.Linq.Expressions.Expression<Func<T, string?>> pocPhone,
        System.Linq.Expressions.Expression<Func<T, string?>> pocEmail)
    {
        validator.RuleFor(address).MaximumLength(500);
        validator.RuleFor(pocName).MaximumLength(150);
        validator.RuleFor(pocPhone).MaximumLength(30);
        validator.RuleFor(pocEmail).MaximumLength(254)
            .Must(email => string.IsNullOrWhiteSpace(email) || new System.ComponentModel.DataAnnotations.EmailAddressAttribute().IsValid(email))
            .WithMessage("Contact email is not a valid email address.");
    }
}

public sealed class UpdateProjectSiteRequest
{
    public string? SiteAddress { get; set; }
    public string? SitePocName { get; set; }
    public string? SitePocPhone { get; set; }
    public string? SitePocEmail { get; set; }
}

public sealed class UpdateProjectSiteRequestValidator : AbstractValidator<UpdateProjectSiteRequest>
{
    public UpdateProjectSiteRequestValidator() =>
        SiteRules.Apply(this, x => x.SiteAddress, x => x.SitePocName, x => x.SitePocPhone, x => x.SitePocEmail);
}

public sealed class CreateProjectRequestValidator : AbstractValidator<CreateProjectRequest>
{
    public CreateProjectRequestValidator()
    {
        SiteRules.Apply(this, x => x.SiteAddress, x => x.SitePocName, x => x.SitePocPhone, x => x.SitePocEmail);
        RuleFor(x => x.Code).NotEmpty().MaximumLength(50);
        RuleFor(x => x.Name).NotEmpty().MaximumLength(200);
        RuleFor(x => x.CurrencyCode).Length(3).When(x => !string.IsNullOrEmpty(x.CurrencyCode));
        RuleFor(x => x.Budget).GreaterThanOrEqualTo(0).When(x => x.Budget.HasValue);
        RuleFor(x => x.PlannedEndDate)
            .GreaterThanOrEqualTo(x => x.StartDate!.Value)
            .When(x => x.StartDate.HasValue && x.PlannedEndDate.HasValue)
            .WithMessage("PlannedEndDate must be on or after StartDate.");
    }
}

public sealed class UpdateProjectRequestValidator : AbstractValidator<UpdateProjectRequest>
{
    public UpdateProjectRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(200);
        RuleFor(x => x.CurrencyCode).Length(3).When(x => !string.IsNullOrEmpty(x.CurrencyCode));
        RuleFor(x => x.Budget).GreaterThanOrEqualTo(0).When(x => x.Budget.HasValue);
        RuleFor(x => x.CompletionPercentage)
            .InclusiveBetween(0, 100).When(x => x.CompletionPercentage.HasValue);
        RuleFor(x => x.PlannedEndDate)
            .GreaterThanOrEqualTo(x => x.StartDate!.Value)
            .When(x => x.StartDate.HasValue && x.PlannedEndDate.HasValue)
            .WithMessage("PlannedEndDate must be on or after StartDate.");
    }
}
