# Instrumental Variables

Instrumental variables, usually shortened to IV, are a method for estimating causal effects when ordinary least squares regression would give a biased answer. These lecture notes explain why that bias arises, what makes a variable a valid instrument, how two-stage least squares works, and what an IV estimate actually measures.

## The problem of endogeneity

Suppose we want to know how much an extra year of schooling raises a person's wages. A natural first step is to regress log wages on years of schooling using ordinary least squares. The trouble is that schooling is not assigned at random. People who stay in school longer may also differ in ability, motivation or family background, and these unobserved traits affect wages directly.

When an explanatory variable is correlated with the error term of the regression, the variable is called endogenous. Endogeneity has three classic sources: omitted variables, such as unmeasured ability; measurement error in the explanatory variable; and simultaneity, where the outcome also affects the explanatory variable, as when price and quantity are determined together by supply and demand. In each case the OLS estimator is biased and inconsistent, meaning that collecting more data does not make the bias go away.

## What an instrument is

An instrument is a variable that shifts the endogenous explanatory variable but has no other route to the outcome. To be valid, an instrument must satisfy two conditions.

The first is relevance: the instrument must be correlated with the endogenous variable. This condition can be checked in the data by regressing the endogenous variable on the instrument and any control variables.

The second is exogeneity, often stated as the exclusion restriction: the instrument must be uncorrelated with the error term, so that it affects the outcome only through the endogenous variable. This condition cannot be tested directly when there is just one instrument for one endogenous variable. It has to be defended with economic reasoning and knowledge of how the instrument came about.

A good way to think about an instrument is as a natural experiment. It creates variation in the explanatory variable that is as good as random with respect to the outcome, and IV uses only that variation to estimate the effect.

## Two-stage least squares

The most common IV estimator is two-stage least squares, or 2SLS. In the first stage, the endogenous variable is regressed on the instrument and all exogenous control variables, and the fitted values are saved. These fitted values keep only the part of the endogenous variable's variation that is explained by the instrument.

In the second stage, the outcome is regressed on the fitted values from the first stage and the same control variables. The coefficient on the fitted values is the 2SLS estimate of the causal effect.

Running the second stage by hand with ordinary regression software gives the right coefficient but the wrong standard errors, because the software does not account for the fact that the fitted values were themselves estimated. In practice researchers use a dedicated IV command that computes correct standard errors.

With one instrument and one endogenous regressor, the IV estimate has a simple form: the reduced-form effect of the instrument on the outcome divided by the first-stage effect of the instrument on the endogenous variable. This ratio is known as the Wald estimator when the instrument is binary.

## Weak instruments

An instrument that is only weakly correlated with the endogenous variable causes serious problems. With a weak instrument, the 2SLS estimate is biased towards the OLS estimate in finite samples, its standard errors are unreliable, and even a tiny violation of the exclusion restriction can produce a large bias.

The standard diagnostic is the F-statistic from the first-stage regression testing that the instruments' coefficients are zero. A widely used rule of thumb, associated with Staiger and Stock, treats a first-stage F-statistic below 10 as a warning sign of weak instruments. More recent work suggests that a considerably higher threshold may be needed for reliable inference, so a first-stage F just above 10 should not be taken as reassurance.

## Testing overidentifying restrictions

When there are more instruments than endogenous variables, the model is overidentified. In that case researchers can run an overidentification test, such as the Sargan test or Hansen's J test. The test asks whether the different instruments give estimates that are consistent with each other.

Passing an overidentification test is weak evidence of validity. If all the instruments are invalid in the same direction, they can agree with each other and still all be wrong. The test can reject but never prove the exclusion restriction.

## What IV estimates: the local average treatment effect

When the effect of the treatment differs from person to person, IV does not in general estimate the average effect for the whole population. Imbens and Angrist showed in 1994 that, under a monotonicity assumption, IV estimates the local average treatment effect, or LATE: the average effect for compliers.

Compliers are the people whose treatment status is changed by the instrument. Always-takers would take the treatment whatever the instrument says, and never-takers would refuse it regardless; the instrument tells us nothing about the effect for them. Monotonicity rules out defiers, people who do the opposite of what the instrument encourages. Different instruments can therefore produce different, equally valid estimates, because each one identifies the effect for a different group of compliers.

## Classic applications

In a famous study, Angrist and Krueger used quarter of birth as an instrument for years of schooling. Because of school-entry rules and compulsory schooling laws, people born early in the year could legally leave school with slightly less education than people born later in the year. Quarter of birth is plausibly unrelated to ability, yet it shifts schooling a little.

David Card used whether a person grew up near a four-year college as an instrument for education, on the reasoning that living close to a college lowers the cost of attending. Critics have questioned whether college proximity is really unrelated to family background, which illustrates how much IV studies depend on the credibility of the exclusion restriction.

In the market for a good, a supply shifter such as weather that affects the cost of production can serve as an instrument for price when estimating the demand curve, because it moves the supply curve along a stable demand curve.
