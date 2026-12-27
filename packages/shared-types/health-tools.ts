export type FoodSummary = {id:number;name:string;dataset:string};
export type FoodNutrient = {id:number;name:string;unit:string;per_100_g:number;quantification_limit:number|null};
export type FoodDetail = FoodSummary & {nutrients:FoodNutrient[]};
export type FoodSearch = {items:FoodSummary[];total:number};

export const portionPresets = [100,250,500,1000];
export const portionLabel = (grams:number) => grams === 1000 ? '1 kg' : `${grams} g`;
export const validPortion = (grams:number) => Number.isFinite(grams) && grams >= 0.1 && grams <= 10000;
export const usdaFoodUrl = (id:number) => `https://fdc.nal.usda.gov/food-details/${id}/nutrients`;

const nutrientFormat = new Intl.NumberFormat(undefined,{maximumSignificantDigits:6});
const nutrientUnits:Record<string,string> = {g:'g',mg:'mg','µg':'µg','μg':'µg',ug:'µg',kcal:'kcal',kj:'kJ',iu:'IU'};

export function portionAmount(nutrient:FoodNutrient,grams:number) {
  const limit = nutrient.quantification_limit;
  const amount = nutrientFormat.format((limit ?? nutrient.per_100_g) * grams / 100);
  const unit = nutrientUnits[nutrient.unit.toLowerCase()] ?? nutrient.unit;
  return (limit === null ? '' : '< ')+amount+' '+unit;
}

const featuredNutrients = [
  {label:'Calories',ids:[1008,2047,2048]},
  {label:'Protein',ids:[1003]},
  {label:'Total fat',ids:[1004]},
  {label:'Carbohydrates',ids:[1005]},
  {label:'Fiber',ids:[1079]},
  {label:'Total sugars',ids:[2000,1063]},
  {label:'Sodium',ids:[1093]},
];

export function portionSummary(food:FoodDetail,grams:number) {
  const reported = new Map(food.nutrients.map(nutrient => [nutrient.id,nutrient]));
  return featuredNutrients.map(({label,ids}) => {
    const value = ids.map(id => reported.get(id)).find(nutrient => nutrient !== undefined);
    return {label,amount:value ? portionAmount(value,grams) : 'Unreported'};
  });
}

export const adultBmiUrl = 'https://www.cdc.gov/bmi/adult-calculator/bmi-categories.html';
export const adultBmiCategories = [
  {label:'Underweight',minimum:0,range:'Below 18.5'},
  {label:'Healthy weight',minimum:18.5,range:'18.5 to under 25'},
  {label:'Overweight',minimum:25,range:'25 to under 30'},
  {label:'Obesity class 1',minimum:30,range:'30 to under 35'},
  {label:'Obesity class 2',minimum:35,range:'35 to under 40'},
  {label:'Obesity class 3',minimum:40,range:'40 or higher'},
];

export function adultBmi(heightCm:number,weightKg:number) {
  if (!Number.isFinite(heightCm) || !Number.isFinite(weightKg) || heightCm <= 0 || weightKg <= 0) return null;
  const heightSquared = (heightCm / 100) ** 2;
  const bmi = weightKg / heightSquared;
  if (!Number.isFinite(bmi)) return null;
  const category = adultBmiCategories.filter(entry => bmi >= entry.minimum).at(-1)!;
  const minimumKg = adultBmiCategories[1].minimum * heightSquared;
  const upperBoundaryKg = adultBmiCategories[2].minimum * heightSquared;
  return {bmi,category,minimumKg,upperBoundaryKg,
    relativeKg:weightKg < minimumKg ? weightKg-minimumKg : weightKg >= upperBoundaryKg ? weightKg-upperBoundaryKg : null};
}

export function bmiWeightComparison(relativeKg:number|null) {
  if (relativeKg === null) return 'Within the healthy BMI range at this height.';
  if (relativeKg === 0) return 'At the upper boundary of the healthy BMI range.';
  const amount = Math.abs(relativeKg);
  const quantity = amount < 0.1 ? 'Less than 0.1 kg' : amount.toFixed(1)+' kg';
  return quantity+(relativeKg < 0 ? ' below the lower boundary.' : ' above the upper boundary.');
}
