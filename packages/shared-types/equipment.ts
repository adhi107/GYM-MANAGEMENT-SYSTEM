export type EquipmentGuide = {
  name:string;category:string;uses:string;setup:string;technique:string;avoid:string;source:string|null;
};

export type CatalogueEquipment = EquipmentGuide & {id:string};

export type AssignedEquipment = {
  id:string;name:string;asset_code:string;status:'operational'|'service'|'retired';
  instructions:string;guide:EquipmentGuide|null;
};
