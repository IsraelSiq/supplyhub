import type { AttributeSchema } from "./schema/catalog";
import type { BaseUnit } from "@/modules/catalog/units";
import type { DocumentType } from "@/modules/compliance/restriction";

export type SeedProduct = {
  key: string;
  name: string;
  brand?: string;
  gtinEan?: string;
  ncm?: string;
  baseUnit: BaseUnit;
  restricted?: boolean;
  requiredBuyerDocTypes?: DocumentType[];
  attributes?: Record<string, string | number | boolean>;
  aliases?: string[];
};

export type SeedCategory = {
  slug: string;
  name: string;
  restrictionLevel: "NONE" | "RESTRICTED";
  requiredBuyerDocTypes: DocumentType[];
  attributeSchema: AttributeSchema;
  products: SeedProduct[];
};

export type SeedSegment = {
  slug: string;
  name: string;
  description: string;
  isRegulated: boolean;
  categories: SeedCategory[];
};

export type SeedOffer = {
  productKey: string;
  sku: string;
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
  referencePriceCents?: number;
  packUnit: string;
  packQuantity: number;
  tiers?: {
    minQuantity: number;
    maxQuantity: number | null;
    unitPriceCents: number;
  }[];
};

export type SeedOrganization = {
  legalName: string;
  tradeName: string;
  cnpj: string;
  isBuyer: boolean;
  isSupplier: boolean;
  email: string;
  whatsapp: string;
  cep: string;
  state: string;
  city: string;
  coverage?: (
    | { type: "BRASIL" }
    | { type: "STATE"; state: string }
    | { type: "CITY"; state: string; city: string }
    | { type: "CEP_RANGE"; cepStart: string; cepEnd: string }
  )[];
  offers?: SeedOffer[];
  user: { name: string; email: string };
};

const vetAttributes: AttributeSchema = {
  principioAtivo: { label: "Princípio ativo", type: "text" },
  especie: {
    label: "Espécie",
    type: "select",
    options: ["Cães", "Gatos", "Cães e gatos", "Equinos", "Bovinos"],
  },
  apresentacao: { label: "Apresentação", type: "text" },
};

export const seedSegments: SeedSegment[] = [
  {
    slug: "saude-animal",
    name: "Saúde animal e hospitalar veterinário",
    description:
      "Medicamentos pet, injetáveis, itens cirúrgicos, uso clínico e insumos para hotel pet.",
    isRegulated: true,
    categories: [
      {
        slug: "medicamentos-orais",
        name: "Medicamentos orais (comprimidos)",
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: vetAttributes,
        products: [
          {
            key: "vermifugo-caes-10kg",
            name: "Vermífugo para cães até 10 kg",
            brand: "VetPharma",
            baseUnit: "UN",
            attributes: {
              principioAtivo: "Praziquantel + Pirantel",
              especie: "Cães",
              apresentacao: "Comprimido",
            },
            aliases: ["vermifugo", "verme cao"],
          },
          {
            key: "antipulgas-gatos",
            name: "Antipulgas oral para gatos",
            brand: "PetCare",
            baseUnit: "UN",
            attributes: {
              principioAtivo: "Nitenpiram",
              especie: "Gatos",
              apresentacao: "Comprimido",
            },
          },
        ],
      },
      {
        slug: "injetaveis",
        name: "Medicamentos injetáveis",
        restrictionLevel: "RESTRICTED",
        requiredBuyerDocTypes: ["CRMV"],
        attributeSchema: vetAttributes,
        products: [
          {
            key: "antibiotico-injetavel-50ml",
            name: "Antibiótico injetável 50 ml",
            brand: "VetPharma",
            baseUnit: "ML",
            attributes: {
              principioAtivo: "Enrofloxacina 10%",
              especie: "Cães e gatos",
              apresentacao: "Frasco 50 ml",
            },
          },
          {
            key: "anti-inflamatorio-injetavel-10ml",
            name: "Anti-inflamatório injetável 10 ml",
            brand: "Animalis",
            baseUnit: "ML",
            attributes: {
              principioAtivo: "Meloxicam 0,2%",
              especie: "Cães e gatos",
              apresentacao: "Frasco 10 ml",
            },
          },
        ],
      },
      {
        slug: "cirurgico-hospitalar",
        name: "Medicamentos e materiais cirúrgicos",
        restrictionLevel: "RESTRICTED",
        requiredBuyerDocTypes: ["CRMV", "ALVARA"],
        attributeSchema: vetAttributes,
        products: [
          {
            key: "anestesico-geral",
            name: "Anestésico geral injetável",
            brand: "Animalis",
            baseUnit: "ML",
            requiredBuyerDocTypes: ["MAPA"],
            attributes: {
              principioAtivo: "Propofol 1%",
              especie: "Cães e gatos",
              apresentacao: "Ampola 20 ml",
            },
          },
          {
            key: "fio-sutura-nylon",
            name: "Fio de sutura nylon 3-0",
            brand: "SuturaVet",
            baseUnit: "UN",
            attributes: { apresentacao: "Envelope com agulha" },
          },
        ],
      },
      {
        slug: "uso-clinico",
        name: "Uso clínico comum",
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: {
          material: { label: "Material", type: "text" },
          tamanho: { label: "Tamanho", type: "text" },
        },
        products: [
          {
            key: "luva-procedimento-m",
            name: "Luva de procedimento nitrílica M",
            brand: "SafeHand",
            baseUnit: "UN",
            attributes: { material: "Nitrílica", tamanho: "M" },
            aliases: ["luva nitrilica"],
          },
          {
            key: "seringa-5ml",
            name: "Seringa descartável 5 ml",
            brand: "MedPlus",
            baseUnit: "UN",
            attributes: { material: "Polipropileno", tamanho: "5 ml" },
          },
          {
            key: "antisseptico-clorexidina",
            name: "Antisséptico clorexidina 2% 1 L",
            brand: "MedPlus",
            baseUnit: "ML",
            restricted: true,
            requiredBuyerDocTypes: ["CRMV"],
            attributes: { material: "Solução aquosa", tamanho: "1 L" },
          },
        ],
      },
      {
        slug: "hotel-pet",
        name: "Hotel pet e higiene",
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: {
          porte: { label: "Porte", type: "select", options: ["P", "M", "G"] },
        },
        products: [
          {
            key: "tapete-higienico",
            name: "Tapete higiênico 60x60",
            brand: "PetClean",
            baseUnit: "UN",
            attributes: { porte: "M" },
          },
          {
            key: "shampoo-neutro-5l",
            name: "Shampoo neutro pet 5 L",
            brand: "PetClean",
            baseUnit: "ML",
          },
        ],
      },
    ],
  },
  {
    slug: "escritorio-limpeza",
    name: "Escritório e limpeza",
    description:
      "Materiais de escritório, descartáveis e produtos de limpeza para qualquer empresa.",
    isRegulated: false,
    categories: [
      {
        slug: "papelaria",
        name: "Papelaria",
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: {
          formato: { label: "Formato", type: "text" },
          gramatura: { label: "Gramatura", type: "number", unit: "g/m²" },
        },
        products: [
          {
            key: "papel-a4",
            name: "Papel sulfite A4 75 g",
            brand: "Office",
            gtinEan: "7891234567895",
            baseUnit: "UN",
            attributes: { formato: "A4", gramatura: 75 },
            aliases: ["sulfite", "papel a4"],
          },
          {
            key: "caneta-azul",
            name: "Caneta esferográfica azul",
            brand: "Escrita",
            baseUnit: "UN",
          },
        ],
      },
      {
        slug: "limpeza",
        name: "Produtos de limpeza",
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: {
          volume: { label: "Volume", type: "text" },
        },
        products: [
          {
            key: "detergente-5l",
            name: "Detergente neutro 5 L",
            brand: "Limpex",
            baseUnit: "ML",
            attributes: { volume: "5 L" },
          },
          {
            key: "papel-toalha",
            name: "Papel toalha interfolhado",
            brand: "Limpex",
            baseUnit: "UN",
            aliases: ["papel toalha"],
          },
        ],
      },
    ],
  },
];

export const seedOrganizations: SeedOrganization[] = [
  {
    legalName: "Distribuidora VetSul Ltda",
    tradeName: "VetSul Distribuidora",
    cnpj: "11222333000181",
    isBuyer: false,
    isSupplier: true,
    email: "vendas@vetsul.example",
    whatsapp: "51999990001",
    cep: "90010000",
    state: "RS",
    city: "Porto Alegre",
    coverage: [
      { type: "STATE", state: "RS" },
      { type: "STATE", state: "SC" },
    ],
    user: { name: "Ana Vendas", email: "ana@vetsul.example" },
    offers: [
      {
        productKey: "vermifugo-caes-10kg",
        sku: "VS-VERM-10",
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 2490,
        packUnit: "CX",
        packQuantity: 4,
        tiers: [
          { minQuantity: 1, maxQuantity: 9, unitPriceCents: 2490 },
          { minQuantity: 10, maxQuantity: 49, unitPriceCents: 2290 },
          { minQuantity: 50, maxQuantity: null, unitPriceCents: 2090 },
        ],
      },
      {
        productKey: "antibiotico-injetavel-50ml",
        sku: "VS-ATB-50",
        priceMode: "ON_QUOTE",
        packUnit: "FR",
        packQuantity: 50,
      },
      {
        productKey: "anestesico-geral",
        sku: "VS-ANES-20",
        priceMode: "ON_QUOTE",
        packUnit: "CX",
        packQuantity: 100,
      },
      {
        productKey: "luva-procedimento-m",
        sku: "VS-LUVA-M",
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 4990,
        packUnit: "CX",
        packQuantity: 100,
      },
    ],
  },
  {
    legalName: "Brasil Suprimentos Comercial S.A.",
    tradeName: "Brasil Suprimentos",
    cnpj: "44555666000199",
    isBuyer: true,
    isSupplier: true,
    email: "comercial@brasilsuprimentos.example",
    whatsapp: "11988880002",
    cep: "01310100",
    state: "SP",
    city: "São Paulo",
    coverage: [{ type: "BRASIL" }],
    user: { name: "Bruno Comercial", email: "bruno@brasilsuprimentos.example" },
    offers: [
      {
        productKey: "papel-a4",
        sku: "BS-A4-500",
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 2890,
        packUnit: "RESMA",
        packQuantity: 500,
        tiers: [
          { minQuantity: 1, maxQuantity: 19, unitPriceCents: 2890 },
          { minQuantity: 20, maxQuantity: null, unitPriceCents: 2590 },
        ],
      },
      {
        productKey: "detergente-5l",
        sku: "BS-DET-5L",
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 1990,
        packUnit: "GL",
        packQuantity: 5000,
      },
      {
        productKey: "luva-procedimento-m",
        sku: "BS-LUVA-M",
        priceMode: "ON_QUOTE",
        packUnit: "CX",
        packQuantity: 100,
      },
      {
        productKey: "tapete-higienico",
        sku: "BS-TAP-30",
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 5990,
        packUnit: "PCT",
        packQuantity: 30,
      },
    ],
  },
  {
    legalName: "Clínica e Hotel Pet Bem Estar Ltda",
    tradeName: "Pet Bem Estar",
    cnpj: "77888999000155",
    isBuyer: true,
    isSupplier: false,
    email: "compras@petbemestar.example",
    whatsapp: "51977770003",
    cep: "90450000",
    state: "RS",
    city: "Porto Alegre",
    user: { name: "Carla Compras", email: "carla@petbemestar.example" },
  },
];

export function allSeedProducts() {
  return seedSegments.flatMap((segment) =>
    segment.categories.flatMap((category) =>
      category.products.map((product) => ({ segment, category, product })),
    ),
  );
}
