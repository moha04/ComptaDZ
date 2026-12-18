import { AccountSCF, Language } from '../types';

export const SCF_LEGAL_REFERENCE = {
  fr: 'Arrêté du 23 Rajab 1429 correspondant au 26 juillet 2008 (JORADP n° 19 du 25 mars 2009)',
  ar: 'القرار الوزاري المؤرخ في 23 رجب عام 1429 الموافق 26 جويلية 2008 (الجريدة الرسمية رقم 19 بتاريخ 25 مارس 2009)',
  en: 'Ministerial Order of 26 July 2008 (Official Gazette JORADP No. 19 of 25 March 2009)',
};

type RawScfEntry = [
  code: string,
  name: string,
  nameAr: string,
  nameEn: string,
  parentId?: string,
  description?: string,
];

const RAW_OFFICIAL_SCF_DATA: RawScfEntry[] = [
  // =========================================================================
  // CLASSE 1 : COMPTES DE CAPITAUX (حسابات رؤوس الأموال)
  // =========================================================================
  ['1', 'COMPTES DE CAPITAUX', 'حسابات رؤوس الأموال', 'Capital Accounts'],
  ['10', 'Capital, réserves et assimilés', 'رأس المال، الاحتياطات وما يماثلها', 'Capital, Reserves and Equivalent', '1'],
  ['101', 'Capital émis ou capital social ou fonds de dotation, ou fonds d’exploitation', 'رأس المال الصادر أو رأس مال الشركة أو أموال الاستغلال', 'Issued / Share Capital or Endowment Fund', '10'],
  ['103', 'Primes liées au capital social', 'العلاوات المرتبطة برأس مال الشركة', 'Share Premiums', '10'],
  ['104', "Écart d'évaluation", 'فارق التقييم', 'Valuation Difference', '10'],
  ['105', 'Écart de réévaluation', 'فارق إعادة التقييم', 'Revaluation Reserve', '10'],
  ['106', 'Réserves (légale, statutaire, ordinaire, réglementée)', 'الاحتياطات (القانونية، الأساسية، العادية، المنظمة)', 'Reserves (Legal, Statutory, Ordinary, Regulated)', '10'],
  ['107', "Écart d'équivalence", 'فارق المعادلة', 'Equity Method Difference', '10'],
  ['108', "Compte de l'exploitant", 'حساب المستغل', 'Owner / Sole Proprietor Account', '10'],
  ['109', 'Capital souscrit non appelé', 'رأس المال المكتتب غير المستعان به', 'Subscribed Capital Uncalled', '10'],
  ['11', 'Report à nouveau', 'الترحيل من جديد', 'Retained Earnings Carried Forward', '1'],
  ['12', "Résultat de l'exercice", 'نتيجة السنة المالية', 'Net Profit or Loss for the Period', '1'],
  ['13', "Produits et charges différés – hors cycle d'exploitation", 'المنتوجات والأعباء المؤجلة – خارج دورة الاستغلال', 'Deferred Income and Expenses – Non-Operating', '1'],
  ['131', "Subventions d'équipement", 'إعانات التجهيز', 'Equipment Grants', '13'],
  ['132', "Autres subventions d'investissements", 'إعانات الاستثمارات الأخرى', 'Other Investment Grants', '13'],
  ['133', 'Impôts différés actif', 'الضرائب المؤجلة على الأصول', 'Deferred Tax Assets', '13'],
  ['134', 'Impôts différés passif', 'الضرائب المؤجلة على الخصوم', 'Deferred Tax Liabilities', '13'],
  ['138', 'Autres produits et charges différés', 'المنتوجات والأعباء المؤجلة الأخرى', 'Other Deferred Income and Expenses', '13'],
  ['15', 'Provisions pour charges – passifs non courants', 'المؤونات للأعباء – الخصوم غير الجارية', 'Provisions for Liabilities – Non-Current', '1'],
  ['153', 'Provisions pour pensions et obligations similaires', 'المؤونات للمعاشات والالتزامات المماثلة', 'Provisions for Pensions and Similar Obligations', '15'],
  ['155', 'Provisions pour impôts', 'المؤونات للضرائب', 'Provisions for Taxes', '15'],
  ['156', 'Provisions pour renouvellement des immobilisations (concession)', 'المؤونات لتجديد التثبيتات (الامتياز)', 'Provisions for Renewal of Concession Assets', '15'],
  ['158', 'Autres provisions pour charges – passifs non courants', 'المؤونات الأخرى للأعباء – الخصوم غير الجارية', 'Other Provisions for Liabilities – Non-Current', '15'],
  ['16', 'Emprunts et dettes assimilés', 'الاقتراضات والديون المماثلة', 'Borrowings and Similar Financial Liabilities', '1'],
  ['161', 'Titres participatifs', 'السندات التساهمية', 'Participating Securities', '16'],
  ['162', 'Emprunts obligataires convertibles', 'الاقتراضات السندية القابلة للتحويل', 'Convertible Bond Loans', '16'],
  ['163', 'Autres emprunts obligataires', 'الاقتراضات السندية الأخرى', 'Other Bond Loans', '16'],
  ['164', 'Emprunts auprès des établissements de crédit', 'الاقتراضات لدى مؤسسات القرض', 'Bank & Credit Institution Borrowings', '16'],
  ['165', 'Dépôts et cautionnements reçus', 'الودائع والكفالات المقبوضة', 'Deposits and Guarantees Received', '16'],
  ['167', 'Dettes sur contrat de location-financement', 'الديون المترتبة على عقد إيجار تمويلي', 'Finance Lease Liabilities', '16'],
  ['168', 'Autres emprunts et dettes assimilés', 'الاقتراضات والديون المماثلة الأخرى', 'Other Borrowings and Similar Debts', '16'],
  ['169', 'Primes de remboursement des obligations', 'علاوات تسديد السندات', 'Bond Redemption Premiums', '16'],
  ['17', 'Dettes rattachées à des participations', 'الديون المرتبطة بالمساهمات', 'Liabilities Related to Equity Participations', '1'],
  ['171', 'Dettes rattachées à des participations groupe', 'الديون المرتبطة بمساهمات المجمع', 'Group Participation Liabilities', '17'],
  ['172', 'Dettes rattachées à des participations hors groupe', 'الديون المرتبطة بمساهمات خارج المجمع', 'Non-Group Participation Liabilities', '17'],
  ['173', 'Dettes rattachées à des sociétés en participation', 'الديون المرتبطة بشركات المساهمة', 'Joint Venture Liabilities', '17'],
  ['178', 'Autres dettes rattachées à des participations', 'الديون الأخرى المرتبطة بالمساهمات', 'Other Participation Liabilities', '17'],
  ['18', 'Comptes de liaison des établissements et sociétés en participation', 'حسابات الارتباط الخاصة بالمؤسسات وشركات المساهمة', 'Branch and Joint Venture Liaison Accounts', '1'],
  ['181', 'Comptes de liaison entre établissements', 'حسابات الارتباط بين المؤسسات', 'Inter-Branch Liaison Accounts', '18'],
  ['188', 'Comptes de liaison entre sociétés en participation', 'حسابات الارتباط بين شركات المساهمة', 'Joint Venture Liaison Accounts', '18'],

  // =========================================================================
  // CLASSE 2 : COMPTES D'IMMOBILISATIONS (حسابات التثبيتات)
  // =========================================================================
  ['2', "COMPTES D'IMMOBILISATIONS", 'حسابات التثبيتات', 'Non-Current / Fixed Assets'],
  ['20', 'Immobilisations incorporelles', 'التثبيتات المعنوية', 'Intangible Assets', '2'],
  ['203', 'Frais de développement immobilisables', 'مصاريف التنمية القابلة للتثبيت', 'Capitalized Development Costs', '20'],
  ['204', 'Logiciels informatiques et assimilés', 'برمجيات المعلوماتية وما شابهها', 'Computer Software and Similar', '20'],
  ['205', 'Concessions et droits similaires, brevets, licences, marques', 'الامتيازات والحقوق المماثلة، البراءات، الرخص، العلامات', 'Concessions, Patents, Licenses & Trademarks', '20'],
  ['207', 'Écart d’acquisition « goodwill »', 'فارق الاقتناء (الشهرة)', 'Goodwill', '20'],
  ['208', 'Autres immobilisations incorporelles', 'التثبيتات المعنوية الأخرى', 'Other Intangible Assets', '20'],
  ['21', 'Immobilisations corporelles', 'التثبيتات العينية', 'Property, Plant and Equipment', '2'],
  ['211', 'Terrains', 'الأراضي', 'Land', '21'],
  ['212', 'Agencements et aménagements de terrain', 'عمليات ترتيب وتهيئة الأراضي', 'Land Improvements', '21'],
  ['213', 'Constructions', 'البناءات', 'Buildings and Constructions', '21'],
  ['215', 'Installations techniques, matériel et outillage industriels', 'المنشآت التقنية، المعدات والأدوات الصناعية', 'Technical Installations, Machinery & Industrial Equipment', '21'],
  ['218', 'Autres immobilisations corporelles', 'التثبيتات العينية الأخرى', 'Other Tangible Assets (Vehicles, IT, Furniture)', '21'],
  ['22', 'Immobilisations en concession', 'التثبيتات في شكل امتياز', 'Concession Assets', '2'],
  ['221', 'Terrains en concession', 'الأراضي الممنوح امتيازها', 'Concession Land', '22'],
  ['222', 'Agencements et aménagements de terrain en concession', 'تهيئة وترتيب الأراضي الممنوح امتيازها', 'Concession Land Improvements', '22'],
  ['223', 'Constructions en concession', 'البناءات الممنوح امتيازها', 'Concession Buildings', '22'],
  ['225', 'Installations techniques en concession', 'المنشآت التقنية الممنوح امتيازها', 'Concession Technical Installations', '22'],
  ['228', 'Autres immobilisations corporelles en concession', 'التثبيتات العينية الأخرى الممنوح امتيازها', 'Other Concession Tangible Assets', '22'],
  ['229', 'Droits du concédant', 'حقوق مانح الامتياز', 'Grantor Rights', '22'],
  ['23', 'Immobilisations en cours', 'التثبيتات الجاري إنجازها', 'Assets Under Construction', '2'],
  ['232', 'Immobilisations corporelles en cours', 'التثبيتات العينية الجاري إنجازها', 'Tangible Assets in Progress', '23'],
  ['237', 'Immobilisations incorporelles en cours', 'التثبيتات المعنوية الجاري إنجازها', 'Intangible Assets in Progress', '23'],
  ['238', "Avances et acomptes versés sur commandes d'immobilisations", 'التسبيقات والحسابات المدفوعة عن طلبات التثبيتات', 'Advances Paid on Fixed Asset Orders', '23'],
  ['26', 'Participations et créances rattachées à des participations', 'المساهمات والحسابات الدائنة الملحقة بمساهمات', 'Equity Participations & Related Receivables', '2'],
  ['261', 'Titres de filiales', 'سندات الفروع', 'Subsidiary Shares', '26'],
  ['262', 'Autres titres de participation', 'سندات المساهمة الأخرى', 'Other Equity Participations', '26'],
  ['265', 'Titres de participation évalués par équivalence (entreprises associées)', 'سندات المساهمة المقومة بواسطة المعادلة (المؤسسات الشريكة)', 'Associates Accounted by Equity Method', '26'],
  ['266', 'Créances rattachées à des participations groupe', 'الحسابات الدائنة الملحقة بمساهمات المجمع', 'Group Participation Receivables', '26'],
  ['267', 'Créances rattachées à des participations hors groupe', 'الحسابات الدائنة الملحقة بمساهمات خارج المجمع', 'Non-Group Participation Receivables', '26'],
  ['268', 'Créances rattachées à des sociétés en participation', 'الحسابات الدائنة الملحقة بشركات المساهمة', 'Joint Venture Receivables', '26'],
  ['269', 'Versements restant à effectuer sur titres de participation non libérés', 'عمليات الدفع الباقية الواجب القيام بها عن سندات مساهمة غير مسددة', 'Uncalled Capital on Equity Participations', '26'],
  ['27', 'Autres immobilisations financières', 'التثبيتات المالية الأخرى', 'Other Financial Assets', '2'],
  ['271', 'Titres immobilisés autres que les titres immobilisés de l’activité de portefeuille', 'السندات المثبتة الأخرى غير السندات المثبتة لنشاط المحفظة', 'Fixed Securities Other Than Portfolio Securities', '27'],
  ['272', 'Titres représentatifs de droit de créance (obligations, bons)', 'السندات التي تمثل حق الدين (السندات والقسائم)', 'Debt Securities (Bonds, Notes)', '27'],
  ['273', 'Titres immobilisés de l’activité de portefeuille', 'السندات المثبتة لنشاط المحفظة', 'Portfolio Activity Fixed Securities', '27'],
  ['274', 'Prêts et créances sur contrat de location-financement', 'القروض والحسابات الدائنة المترتبة على عقد إيجار تمويلي', 'Finance Lease Loans & Receivables', '27'],
  ['275', 'Dépôts et cautionnements versés', 'الودائع والكفالات المدفوعة', 'Deposits and Guarantees Paid', '27'],
  ['276', 'Autres créances immobilisées', 'الحسابات الدائنة الأخرى المثبتة', 'Other Non-Current Receivables', '27'],
  ['279', 'Versements restant à effectuer sur titres immobilisés non libérés', 'عمليات الدفع الباقية الواجب القيام بها عن سندات مثبتة غير مسددة', 'Uncalled Payments on Fixed Securities', '27'],
  ['28', 'Amortissements des immobilisations', 'اهتلاك التثبيتات', 'Accumulated Depreciation & Amortization', '2'],
  ['280', 'Amortissements des immobilisations incorporelles', 'اهتلاك التثبيتات المعنوية', 'Amortization of Intangible Assets', '28'],
  ['281', 'Amortissements des immobilisations corporelles', 'اهتلاك التثبيتات العينية', 'Depreciation of Tangible Assets', '28'],
  ['282', 'Amortissements des immobilisations mises en concession', 'اهتلاك التثبيتات الموضوعة موضع امتياز', 'Amortization of Concession Assets', '28'],
  ['29', 'Pertes de valeur sur immobilisations', 'خسائر القيمة عن التثبيتات', 'Impairment Losses on Fixed Assets', '2'],
  ['290', 'Pertes de valeur sur immobilisations incorporelles', 'خسائر القيمة عن التثبيتات المعنوية', 'Impairment of Intangible Assets', '29'],
  ['291', 'Pertes de valeur sur immobilisations corporelles', 'خسائر القيمة عن التثبيتات العينية', 'Impairment of Tangible Assets', '29'],
  ['292', 'Pertes de valeur sur immobilisations mises en concession', 'خسائر القيمة عن التثبيتات الموضوعة موضع امتياز', 'Impairment of Concession Assets', '29'],
  ['293', 'Pertes de valeur sur immobilisations en cours', 'خسائر القيمة عن التثبيتات الجاري إنجازها', 'Impairment of Assets Under Construction', '29'],
  ['296', 'Pertes de valeur sur participations et créances rattachées à participations', 'خسائر القيمة عن المساهمات والحسابات الدائنة المرتبطة بمساهمات', 'Impairment of Participations', '29'],
  ['297', 'Pertes de valeur sur autres actifs financiers immobilisés', 'خسائر القيمة عن الأصول المالية المثبتة الأخرى', 'Impairment of Other Financial Assets', '29'],

  // =========================================================================
  // CLASSE 3 : COMPTES DE STOCKS ET EN-COURS (حسابات المخزونات والمنتجات قيد التنفيذ)
  // =========================================================================
  ['3', 'COMPTES DE STOCKS ET EN-COURS', 'حسابات المخزونات والمنتجات قيد التنفيذ', 'Inventories and Work-in-Progress'],
  ['30', 'Stocks de marchandises', 'مخزونات البضائع', 'Merchandise Inventory', '3'],
  ['31', 'Matières premières et fournitures', 'المواد الأولية واللوازم', 'Raw Materials and Supplies', '3'],
  ['32', 'Autres approvisionnements', 'التموينات الأخرى', 'Other Supplies', '3'],
  ['321', 'Matières consommables', 'المواد القابلة للاستهلاك', 'Consumable Materials', '32'],
  ['322', 'Fournitures consommables', 'اللوازم القابلة للاستهلاك', 'Consumable Supplies', '32'],
  ['326', 'Emballages', 'الأغلفة', 'Packaging Materials', '32'],
  ['33', 'En-cours de production de biens', 'السلع قيد الإنتاج', 'Goods in Process', '3'],
  ['331', 'Produits en cours', 'المنتجات الجاري إنجازها', 'Products in Progress', '33'],
  ['335', 'Travaux en cours', 'الأشغال الجاري إنجازها', 'Works in Progress', '33'],
  ['34', 'En-cours de production de services', 'الخدمات قيد الإنتاج', 'Services in Process', '3'],
  ['341', 'Études en cours', 'الدراسات الجاري إنجازها', 'Studies in Progress', '34'],
  ['345', 'Prestations de services en cours', 'تقديم الخدمات الجاري إنجازها', 'Services in Progress', '34'],
  ['35', 'Stocks de produits', 'مخزونات المنتجات', 'Finished & Intermediate Product Inventories', '3'],
  ['351', 'Produits intermédiaires', 'المنتجات الوسيطة', 'Intermediate Products', '35'],
  ['355', 'Produits finis', 'المنتجات المصنعة', 'Finished Goods', '35'],
  ['358', 'Produits résiduels ou matières de récupération (déchets, rebuts)', 'المنتجات المتبقية أو المواد المسترجعة (النفايات، السقطات)', 'Residual Products & Scrap', '35'],
  ['37', 'Stocks à l’extérieur (en cours de route, en dépôt ou en consignation)', 'المخزونات الموجودة في الخارج (في الطريق، في المستودع أو في الإيداع)', 'Inventories Outside (In Transit or Consignment)', '3'],
  ['38', 'Achats stockés', 'المشتريات المخزنة', 'Stored Purchases (Clearing Account)', '3'],
  ['380', 'Marchandises stockées', 'البضائع المخزنة', 'Stored Merchandise Purchases', '38'],
  ['381', 'Matières premières et fournitures stockées', 'المواد الأولية واللوازم المخزنة', 'Stored Raw Materials Purchases', '38'],
  ['382', 'Autres approvisionnements stockés', 'التموينات الأخرى المخزنة', 'Stored Other Supplies Purchases', '38'],
  ['39', 'Pertes de valeur sur stocks et en-cours', 'خسائر القيمة عن المخزونات والمنتجات قيد التنفيذ', 'Inventory Impairment Losses', '3'],
  ['390', 'Pertes de valeur sur stocks de marchandises', 'خسائر القيمة عن مخزونات البضائع', 'Impairment of Merchandise Inventory', '39'],
  ['391', 'Pertes de valeur sur matières premières et fournitures', 'خسائر القيمة عن المواد الأولية واللوازم', 'Impairment of Raw Materials', '39'],
  ['392', 'Pertes de valeur sur autres approvisionnements', 'خسائر القيمة عن التموينات الأخرى', 'Impairment of Other Supplies', '39'],
  ['393', 'Pertes de valeur sur en-cours de production de biens', 'خسائر القيمة عن السلع قيد الإنتاج', 'Impairment of Goods in Process', '39'],
  ['394', 'Pertes de valeur sur en-cours de production de services', 'خسائر القيمة عن الخدمات قيد الإنتاج', 'Impairment of Services in Process', '39'],
  ['395', 'Pertes de valeur sur stocks de produits', 'خسائر القيمة عن مخزونات المنتجات', 'Impairment of Product Inventories', '39'],
  ['397', 'Pertes de valeur sur stocks à l’extérieur', 'خسائر القيمة عن المخزونات الموجودة في الخارج', 'Impairment of Inventories Outside', '39'],

  // =========================================================================
  // CLASSE 4 : COMPTES DE TIERS (حسابات الغير)
  // =========================================================================
  ['4', 'COMPTES DE TIERS', 'حسابات الغير', 'Third-Party Accounts'],
  ['40', 'Fournisseurs et comptes rattachés', 'الموردون والحسابات الملحقة', 'Suppliers and Related Accounts', '4'],
  ['401', 'Fournisseurs de stocks et services', 'موردو المخزونات والخدمات', 'Trade Suppliers (Goods & Services)', '40'],
  ['403', 'Fournisseurs, effets à payer', 'الموردون، السندات الواجب دفعها', 'Suppliers – Bills Payable', '40'],
  ['404', 'Fournisseurs d’immobilisations', 'موردو التثبيتات', 'Fixed Asset Suppliers', '40'],
  ['405', 'Fournisseurs d’immobilisations, effets à payer', 'موردو التثبيتات، السندات الواجب دفعها', 'Fixed Asset Suppliers – Bills Payable', '40'],
  ['408', 'Fournisseurs – factures non parvenues', 'الموردون – الفواتير التي لم تصل إلى أصحابها', 'Suppliers – Unbilled / Accrued Invoices', '40'],
  ['409', 'Fournisseurs débiteurs : avances et acomptes versés, RRR à obtenir, autres créances', 'الموردون المدينون: التسبيقات والحسابات المدفوعة، التخفيضات المستحقة، الديون الأخرى', 'Supplier Advances, Rebates Receivable & Debit Balances', '40'],
  ['41', 'Clients et comptes rattachés', 'الزبائن والحسابات الملحقة', 'Customers and Related Accounts', '4'],
  ['411', 'Clients', 'الزبائن', 'Trade Receivables / Customers', '41'],
  ['413', 'Clients, effets à recevoir', 'الزبائن، السندات المطلوب تحصيلها', 'Customers – Bills Receivable', '41'],
  ['416', 'Clients douteux', 'الزبائن المشكوك فيهم', 'Doubtful Customers', '41'],
  ['417', 'Créances sur travaux ou prestations en cours', 'الحسابات الدائنة عن الأشغال أو الخدمات الجاري إنجازها', 'Unbilled Contract Work Receivables', '41'],
  ['418', 'Clients – produits non encore facturés', 'الزبائن – المنتوجات التي لم تعد فواتيرها بعد', 'Customers – Accrued Revenue / Invoices to Issue', '41'],
  ['419', 'Clients créditeurs : avances reçues, RRR à accorder et autres avoirs à établir', 'الزبائن الدائنون: التسبيقات المستلمة، التخفيضات الواجب منحها والأرصدة الدائنة الأخرى', 'Customer Advances Received & Credit Notes Due', '41'],
  ['42', 'Personnel et comptes rattachés', 'المستخدمون والحسابات الملحقة', 'Employees and Related Accounts', '4'],
  ['421', 'Personnel, rémunérations dues', 'المستخدمون – الأجور المستحقة', 'Salaries & Wages Payable', '42'],
  ['422', 'Fonds des œuvres sociales', 'أموال الخدمات الاجتماعية', 'Social Works Fund', '42'],
  ['423', 'Participation des salariés aux résultats', 'مشاركة الأجراء في النتائج', 'Employee Profit-Sharing', '42'],
  ['425', 'Personnel, avances et acomptes accordés', 'المستخدمون – التسبيقات والحسابات الممنوحة', 'Employee Advances & Loans', '42'],
  ['426', 'Personnel, dépôts reçus', 'المستخدمون – الودائع المستلمة', 'Employee Deposits Received', '42'],
  ['427', 'Personnel, oppositions', 'المستخدمون – الاعتراضات على الأجور', 'Wage Garnishments / Deductions', '42'],
  ['428', 'Personnel, charges à payer et produits à recevoir', 'المستخدمون – الأعباء الواجب دفعها والمنتوجات المطلوب استلامها', 'Employee Accrued Liabilities & Receivables', '42'],
  ['43', 'Organismes sociaux et comptes rattachés', 'الهيئات الاجتماعية والحسابات الملحقة', 'Social Security & Welfare Organizations', '4'],
  ['431', 'Sécurité sociale (CNAS)', 'الضمان الاجتماعي', 'Social Security (CNAS)', '43'],
  ['432', 'Autres organismes sociaux (CACOBATPH, CASNOS, Mutuelles)', 'الهيئات الاجتماعية الأخرى', 'Other Social Organizations', '43'],
  ['438', 'Organismes sociaux, charges à payer et produits à recevoir', 'الهيئات الاجتماعية – الأعباء الواجب دفعها والمنتوجات المطلوب استلامها', 'Social Organizations – Accrued Charges & Receivables', '43'],
  ['44', 'État, collectivités publiques, organismes internationaux et comptes rattachés', 'الدولة، الجماعات العمومية، الهيئات الدولية والحسابات الملحقة', 'State, Public Authorities & International Bodies', '4'],
  ['441', 'État et autres collectivités publiques, subventions à recevoir', 'الدولة والجماعات العمومية الأخرى، الإعانات المطلوب استلامها', 'State Grants Receivable', '44'],
  ['442', 'État, impôts et taxes recouvrables sur des tiers (IRG / retenues à la source)', 'الدولة، الضرائب والرسوم القابلة للتحصيل من الغير', 'Taxes Recoverable from Third Parties (IRG Withholding)', '44'],
  ['443', 'Opérations particulières avec l’État et les collectivités publiques', 'العمليات الخاصة مع الدولة والجماعات العمومية', 'Special Operations with the State', '44'],
  ['444', 'État, impôts sur les résultats (IBS)', 'الدولة، الضرائب على النتائج', 'Corporate Income Tax (IBS)', '44'],
  ['445', 'État, taxes sur le chiffre d’affaires', 'الدولة، الرسوم على رقم الأعمال', 'Turnover Taxes (VAT / TVA)', '44'],
  ['4456', 'TVA déductible (précompte & achats)', 'الرسم على القيمة المضافة القابل للاسترجاع', 'Deductible VAT (Input TVA)', '445'],
  ['4457', 'TVA collectée (ventes & prestations)', 'الرسم على القيمة المضافة المحصل', 'Collected VAT (Output TVA)', '445'],
  ['4458', 'Taxes sur le chiffre d’affaires à régulariser ou en attente', 'الرسوم على رقم الأعمال للتسوية أو في الانتظار', 'VAT Pending / To Be Regularized', '445'],
  ['446', 'Organismes internationaux', 'الهيئات الدولية', 'International Organizations', '44'],
  ['447', 'Autres impôts, taxes et versements assimilés', 'الضرائب الأخرى، الرسوم والتسديدات المماثلة', 'Other Taxes and Duties Payable', '44'],
  ['448', 'État, charges à payer et produits à recevoir (hors impôts)', 'الدولة، الأعباء الواجب دفعها والمنتوجات المطلوب استلامها (خارج الضرائب)', 'State – Accrued Charges & Receivables (Excl. Taxes)', '44'],
  ['45', 'Groupe et associés', 'المجمع والشركاء', 'Group and Shareholders', '4'],
  ['451', 'Opérations groupe', 'عمليات المجمع', 'Intercompany Group Operations', '45'],
  ['455', 'Associés – comptes courants', 'الشركاء – الحسابات الجارية', 'Shareholders Current Accounts', '45'],
  ['456', 'Associés, opérations sur le capital', 'الشركاء، العمليات على رأس المال', 'Shareholders Capital Operations', '45'],
  ['457', 'Associés, dividendes à payer', 'الشركاء، الأرباح الواجب دفعها', 'Dividends Payable to Shareholders', '45'],
  ['458', 'Associés, opérations faites en commun ou en groupement', 'الشركاء، العمليات المنجزة بالاشتراك أو في تجمع', 'Joint Operations with Associates', '45'],
  ['46', 'Débiteurs divers et créditeurs divers', 'المدينون المختلفون والدائنون المختلفون', 'Sundry Debtors and Creditors', '4'],
  ['462', 'Créances sur cessions d’immobilisations', 'الحسابات الدائنة عن عمليات التنازل عن التثبيتات', 'Receivables from Fixed Asset Disposals', '46'],
  ['464', 'Dettes sur acquisitions de valeurs mobilières de placement et instruments financiers dérivés', 'الديون عن اقتناء القيم المنقولة للتوظيف والأدوات المالية المشتقة', 'Payables on Marketable Securities Acquisitions', '46'],
  ['465', 'Créances sur cessions de valeurs mobilières de placement et instruments financiers dérivés', 'الحسابات الدائنة عن التنازل عن القيم المنقولة للتوظيف والأدوات المالية المشتقة', 'Receivables from Marketable Securities Disposals', '46'],
  ['467', 'Autres comptes débiteurs ou créditeurs', 'الحسابات الأخرى المدينة أو الدائنة', 'Other Debtors and Creditors', '46'],
  ['468', 'Diverses charges à payer et produits à recevoir', 'الأعباء المتنوعة الواجب دفعها والمنتوجات المطلوب استلامها', 'Sundry Accrued Expenses & Income', '46'],
  ['47', 'Comptes transitoires ou d’attente', 'الحسابات الانتقالية أو حسابات الانتظار', 'Suspense and Transitory Accounts', '4'],
  ['48', 'Charges ou produits constatés d’avance et provisions', 'الأعباء أو المنتوجات المعاينة مسبقاً والمؤونات', 'Prepaid Expenses, Deferred Income & Current Provisions', '4'],
  ['481', 'Provisions – passifs courants', 'المؤونات – الخصوم الجارية', 'Provisions – Current Liabilities', '48'],
  ['486', 'Charges constatées d’avance', 'الأعباء المعاينة مسبقاً', 'Prepaid Expenses', '48'],
  ['487', 'Produits constatés d’avance', 'المنتوجات المعاينة مسبقاً', 'Deferred Revenue', '48'],
  ['49', 'Pertes de valeur sur comptes de tiers', 'خسائر القيمة عن حسابات الغير', 'Impairment Losses on Third-Party Accounts', '4'],
  ['491', 'Pertes de valeur sur comptes de clients', 'خسائر القيمة عن حسابات الزبائن', 'Allowance for Doubtful Customer Accounts', '49'],
  ['495', 'Pertes de valeur sur comptes du groupe et sur associés', 'خسائر القيمة عن حسابات المجمع والشركاء', 'Impairment of Group & Associate Accounts', '49'],
  ['496', 'Pertes de valeur sur comptes de débiteurs divers', 'خسائر القيمة عن حسابات المدينين المختلفين', 'Impairment of Sundry Debtors', '49'],
  ['498', 'Pertes de valeur sur autres comptes de tiers', 'خسائر القيمة عن حسابات الغير الأخرى', 'Impairment of Other Third-Party Accounts', '49'],

  // =========================================================================
  // CLASSE 5 : COMPTES FINANCIERS (الحسابات المالية)
  // =========================================================================
  ['5', 'COMPTES FINANCIERS', 'الحسابات المالية', 'Financial & Treasury Accounts'],
  ['50', 'Valeurs mobilières de placement', 'القيم المنقولة للتوظيف', 'Short-Term Marketable Securities', '5'],
  ['501', 'Parts dans des entreprises liées', 'الحصص في المؤسسات المرتبطة', 'Shares in Related Undertakings', '50'],
  ['502', 'Actions propres', 'الأسهم الخاصة', 'Treasury Shares', '50'],
  ['503', 'Autres actions ou titres conférant un droit de propriété', 'الأسهم الأخرى أو السندات المخولة حق الملكية', 'Other Equity Securities', '50'],
  ['506', 'Obligations, bons du Trésor et bons de caisse à court terme', 'السندات، قسائم الخزينة وقسائم الصندوق القصيرة الأجل', 'Short-Term Bonds & Treasury Bills', '50'],
  ['508', 'Autres valeurs mobilières de placement et créances assimilées', 'القيم المنقولة الأخرى للتوظيف والحسابات الدائنة المماثلة', 'Other Marketable Securities', '50'],
  ['509', 'Versements restant à effectuer sur valeurs mobilières de placement non libérées', 'التسديدات الباقية الواجب القيام بها عن القيم المنقولة للتوظيف غير المسددة', 'Uncalled Payments on Marketable Securities', '50'],
  ['51', 'Banques, établissements financiers et assimilés', 'البنوك، المؤسسات المالية وما شابهها', 'Banks, Financial Institutions and Equivalent', '5'],
  ['511', 'Valeurs à l’encaissement', 'القيم المطلوب تحصيلها', 'Checks and Bills for Collection', '51'],
  ['512', 'Banques comptes courants', 'البنوك – الحسابات الجارية', 'Bank Current Accounts', '51'],
  ['515', 'Trésor public et établissements publics', 'الخزينة العمومية والمؤسسات العمومية', 'Public Treasury & State Institutions', '51'],
  ['517', 'Autres organismes financiers (CCP, Algérie Poste)', 'الهيئات المالية الأخرى (الحساب الجاري البريدي CCP)', 'Other Financial Institutions (CCP / Postal Checking)', '51'],
  ['518', 'Intérêts courus', 'الفوائد الجارية', 'Accrued Bank Interest', '51'],
  ['519', 'Concours bancaires courants', 'المساهمات البنكية الجارية', 'Bank Overdrafts & Short-Term Facilities', '51'],
  ['52', 'Instruments financiers dérivés', 'الأدوات المالية المشتقة', 'Derivative Financial Instruments', '5'],
  ['53', 'Caisse', 'الصندوق', 'Cash on Hand', '5'],
  ['54', 'Régies d’avances et accréditifs', 'وكالات التسبيقات والاعتمادات', 'Imprest Accounts & Letters of Credit', '5'],
  ['541', 'Régies d’avances', 'وكالات التسبيقات', 'Petty Cash / Imprest Funds', '54'],
  ['542', 'Accréditifs', 'الاعتمادات المستندية', 'Letters of Credit', '54'],
  ['58', 'Virements internes', 'التحويلات الداخلية', 'Internal Cash Transfers', '5'],
  ['581', 'Virements de fonds', 'تحويلات الأموال', 'Internal Fund Transfers', '58'],
  ['588', 'Autres virements internes', 'التحويلات الداخلية الأخرى', 'Other Internal Transfers', '58'],
  ['59', 'Pertes de valeur sur actifs financiers courants', 'خسائر القيمة عن الأصول المالية الجارية', 'Impairment Losses on Current Financial Assets', '5'],
  ['591', 'Pertes de valeur sur valeurs en banque et établissements financiers', 'خسائر القيمة عن القيم المودعة في البنوك والمؤسسات المالية', 'Impairment of Bank & Financial Balances', '59'],
  ['594', 'Pertes de valeur sur régies d’avances et accréditifs', 'خسائر القيمة عن وكالات التسبيقات والاعتمادات', 'Impairment of Imprest Funds & Letters of Credit', '59'],

  // =========================================================================
  // CLASSE 6 : COMPTES DE CHARGES (حسابات الأعباء)
  // =========================================================================
  ['6', 'COMPTES DE CHARGES', 'حسابات الأعباء', 'Expense Accounts'],
  ['60', 'Achats consommés', 'المشتريات المستهلكة', 'Consumed Purchases', '6'],
  ['600', 'Achats de marchandises vendues', 'مشتريات البضائع المباعة', 'Cost of Goods Sold (Merchandise)', '60'],
  ['601', 'Matières premières', 'المواد الأولية', 'Raw Materials Consumed', '60'],
  ['602', 'Autres approvisionnements', 'التموينات الأخرى', 'Other Supplies Consumed', '60'],
  ['603', 'Variations des stocks', 'تغيرات المخزونات', 'Changes in Inventories', '60'],
  ['604', 'Achats d’études et de prestations de services', 'مشتريات الدراسات وتقديم الخدمات', 'Purchases of Studies and Services', '60'],
  ['605', 'Achats de matériels, équipements et travaux', 'مشتريات المعدات والتجهيزات والأشغال', 'Purchases of Equipment & Works', '60'],
  ['607', 'Achats non stockés de matières et fournitures', 'المشتريات غير المخزنة من المواد واللوازم', 'Non-Stocked Utilities & Supplies (Water, Energy)', '60'],
  ['608', 'Frais accessoires d’achat', 'مصاريف الشراء التابعة', 'Ancillary Purchase Costs', '60'],
  ['609', 'Rabais, remises, ristournes obtenus sur achats', 'التخفيضات والتنزيلات والمحسومات المتحصل عليها عن المشتريات', 'Purchase Rebates & Discounts Obtained', '60'],
  ['61', 'Services extérieurs', 'الخدمات الخارجية', 'External Services', '6'],
  ['611', 'Sous-traitance générale', 'المقاولة من الباطن العامة', 'General Subcontracting', '61'],
  ['613', 'Locations', 'الإيجارات', 'Rentals & Leases', '61'],
  ['614', 'Charges locatives et charges de copropriété', 'الأعباء الإيجارية وأعباء الملكية المشتركة', 'Rental & Co-Ownership Charges', '61'],
  ['615', 'Entretien, réparations et maintenance', 'الصيانة والإصلاحات والرعاية', 'Repairs and Maintenance', '61'],
  ['616', 'Primes d’assurances', 'أقساط التأمينات', 'Insurance Premiums', '61'],
  ['617', 'Études et recherches', 'الدراسات والأبحاث', 'Studies and Research', '61'],
  ['618', 'Documentation et divers', 'التوثيق والمختلفات', 'Documentation & Miscellaneous', '61'],
  ['619', 'Rabais, remises, ristournes obtenus sur services extérieurs', 'التخفيضات والتنزيلات والمحسومات المتحصل عليها عن الخدمات الخارجية', 'Rebates Obtained on External Services', '61'],
  ['62', 'Autres services extérieurs', 'الخدمات الخارجية الأخرى', 'Other External Services', '6'],
  ['621', 'Personnel extérieur à l’entreprise', 'المستخدمون الخارجيون عن المؤسسة', 'External / Temporary Personnel', '62'],
  ['622', 'Rémunérations d’intermédiaires et honoraires', 'أجور الوسطاء والأتعاب', 'Intermediary Fees and Honoraria', '62'],
  ['623', 'Publicité, publication, relations publiques', 'الإشهار، النشر والعلاقات العمومية', 'Advertising, Publications & PR', '62'],
  ['624', 'Transports de biens et transport collectif du personnel', 'نقل السلع والنقل الجماعي للمستخدمين', 'Freight & Staff Collective Transport', '62'],
  ['625', 'Déplacements, missions et réceptions', 'التنقلات، المهام والاستقبالات', 'Travel, Missions & Entertainment', '62'],
  ['626', 'Frais postaux et de télécommunications', 'مصاريف البريد والاتصالات السلكية واللاسلكية', 'Postage and Telecommunications', '62'],
  ['627', 'Services bancaires et assimilés', 'الخدمات المصرفية وما شابهها', 'Bank Charges and Similar Services', '62'],
  ['628', 'Cotisations et divers', 'الاشتراكات والمستجدات (المختلفات)', 'Subscriptions and Miscellaneous', '62'],
  ['629', 'Rabais, remises, ristournes obtenus sur autres services extérieurs', 'التخفيضات والتنزيلات والمحسومات المتحصل عليها عن الخدمات الخارجية الأخرى', 'Rebates Obtained on Other External Services', '62'],
  ['63', 'Charges de personnel', 'أعباء المستخدمين', 'Personnel Expenses', '6'],
  ['631', 'Rémunérations du personnel', 'أجور المستخدمين', 'Employee Salaries and Wages', '63'],
  ['634', 'Rémunérations de l’exploitant individuel', 'أجور المستغل الفردي', 'Sole Proprietor Remuneration', '63'],
  ['635', 'Cotisations aux organismes sociaux', 'الاشتراكات المدفوعة للهيئات الاجتماعية', 'Employer Social Security Contributions', '63'],
  ['637', 'Autres charges sociales', 'الأعباء الاجتماعية الأخرى', 'Other Social Charges', '63'],
  ['638', 'Autres charges de personnel', 'أعباء المستخدمين الأخرى', 'Other Personnel Expenses', '63'],
  ['64', 'Impôts, taxes et versements assimilés', 'الضرائب والرسوم والمدفوعات المماثلة', 'Taxes, Duties and Similar Payments', '6'],
  ['641', 'Impôts, taxes et versements assimilés sur rémunérations', 'الضرائب والرسوم والمدفوعات المماثلة على الأجور', 'Payroll Taxes and Duties', '64'],
  ['642', "Impôts et taxes non récupérables sur chiffre d’affaires (historique TAP)", 'الضرائب والرسوم غير القابلة للاسترجاع على رقم الأعمال (الرسم على النشاط المهني سابقاً)', 'Non-Recoverable Turnover Taxes (TAP — abolished from 2024 per LF 2024)', '64', 'Abolie en Algérie à compter du 1er janvier 2024 (Loi de Finances 2024)'],
  ['645', 'Autres impôts et taxes (hors impôts sur les résultats) & droits de timbre', 'الضرائب والرسوم الأخرى (خارج الضرائب على النتائج) وحقوق الطابع', 'Other Taxes, Duties & Stamp Duty (Timbre Fiscal)', '64'],
  ['65', 'Autres charges opérationnelles', 'الأعباء العملياتية الأخرى', 'Other Operating Expenses', '6'],
  ['651', 'Redevances pour concessions, brevets, licences, logiciels, droits et valeurs similaires', 'الأتاوى المترتبة عن الامتيازات، البراءات، الرخص، البرمجيات والحقوق والقيم المماثلة', 'Royalties for Concessions, Patents & Licenses', '65'],
  ['652', 'Moins-values sur sortie d’actifs immobilisés non financiers', 'نواقص القيمة عن خروج أصول مثبتة غير مالية', 'Losses on Disposal of Non-Financial Fixed Assets', '65'],
  ['653', 'Jetons de présence', 'أتعاب الحضور', 'Directors Attendance Fees', '65'],
  ['654', 'Pertes sur créances irrécouvrables', 'الخسائر عن الحسابات الدائنة غير القابلة للتحصيل', 'Bad Debt Losses Written Off', '65'],
  ['655', 'Quote-part de résultat sur opérations faites en commun', 'حصة النتائج عن العمليات المنجزة بالاشتراك', 'Share of Profit/Loss on Joint Operations', '65'],
  ['656', 'Amendes et pénalités, subventions accordées, dons et libéralités', 'الغرامات والعقوبات، الإعانات الممنوحة، الهبات والتبرعات', 'Fines, Penalties, Grants & Donations', '65'],
  ['657', 'Charges exceptionnelles de gestion courante', 'الأعباء الاستثنائية للتسيير الجاري', 'Exceptional Current Management Expenses', '65'],
  ['658', 'Autres charges de gestion courante', 'الأعباء الأخرى للتسيير الجاري', 'Other Current Management Expenses', '65'],
  ['66', 'Charges financières', 'الأعباء المالية', 'Financial Expenses', '6'],
  ['661', 'Charges d’intérêts', 'أعباء الفوائد', 'Interest Expenses', '66'],
  ['664', 'Pertes sur créances liées à des participations', 'الخسائر عن الحسابات الدائنة المرتبطة بمساهمات', 'Losses on Participation Receivables', '66'],
  ['665', 'Écart d’évaluation sur actifs financiers – Moins-values', 'فارق التقييم عن الأصول المالية – نواقص القيمة', 'Fair Value Losses on Financial Assets', '66'],
  ['666', 'Pertes de change', 'خسائر الصرف', 'Foreign Exchange Losses', '66'],
  ['667', 'Pertes nettes sur cessions d’actifs financiers', 'الخسائر الصافية عن التنازل عن الأصول المالية', 'Net Losses on Disposal of Financial Assets', '66'],
  ['668', 'Autres charges financières', 'الأعباء المالية الأخرى', 'Other Financial Expenses', '66'],
  ['67', 'Éléments extraordinaires (Charges)', 'العناصر غير العادية (الأعباء)', 'Extraordinary Items – Expenses', '6'],
  ['68', 'Dotations aux amortissements, provisions et pertes de valeur', 'المخصصات للاهتلاكات والمؤونات وخسائر القيمة', 'Depreciation, Amortization & Impairment Charges', '6'],
  ['681', 'Dotations aux amortissements, provisions et pertes de valeur – actifs non courants', 'المخصصات للاهتلاكات والمؤونات وخسائر القيمة – الأصول غير الجارية', 'Depreciation & Provisions – Non-Current Assets', '68'],
  ['682', 'Dotations aux amortissements, provisions et pertes de valeur des biens mis en concession', 'المخصصات للاهتلاكات والمؤونات وخسائر القيمة عن السلع الموضوعة موضع امتياز', 'Depreciation & Provisions – Concession Assets', '68'],
  ['685', 'Dotations aux amortissements, provisions et pertes de valeur – actifs courants', 'المخصصات للاهتلاكات والمؤونات وخسائر القيمة – الأصول الجارية', 'Provisions & Impairment – Current Assets', '68'],
  ['686', 'Dotations aux amortissements, provisions et pertes de valeur – éléments financiers', 'المخصصات للاهتلاكات والمؤونات وخسائر القيمة – العناصر المالية', 'Provisions & Impairment – Financial Items', '68'],
  ['69', 'Impôts sur les résultats et assimilés', 'الضرائب على النتائج وما يماثلها', 'Income Taxes', '6'],
  ['692', 'Imposition différée actif', 'الضرائب المؤجلة على الأصول', 'Deferred Tax – Assets', '69'],
  ['693', 'Imposition différée passif', 'الضرائب المؤجلة على الخصوم', 'Deferred Tax – Liabilities', '69'],
  ['695', 'Impôts sur les bénéfices basés sur le résultat des activités ordinaires (IBS)', 'الضرائب على الأرباح المبنية على نتائج الأنشطة العادية', 'Corporate Income Tax on Ordinary Activities (IBS)', '69'],
  ['698', 'Autres impôts sur les résultats', 'الضرائب الأخرى على النتائج', 'Other Income Taxes', '69'],

  // =========================================================================
  // CLASSE 7 : COMPTES DE PRODUITS (حسابات المنتوجات)
  // =========================================================================
  ['7', 'COMPTES DE PRODUITS', 'حسابات المنتوجات', 'Revenue & Income Accounts'],
  ['70', 'Ventes de marchandises et de produits fabriqués, ventes de prestations de services et produits annexes', 'المبيعات من البضائع والمنتجات المصنعة، المبيعات من تقديم الخدمات والمنتوجات الملحقة', 'Sales of Goods, Manufactured Products & Services', '7'],
  ['700', 'Ventes de marchandises', 'المبيعات من البضائع', 'Sales of Merchandise', '70'],
  ['701', 'Ventes de produits finis', 'المبيعات من المنتجات المصنعة', 'Sales of Finished Goods', '70'],
  ['702', 'Ventes de produits intermédiaires', 'المبيعات من المنتجات الوسيطة', 'Sales of Intermediate Products', '70'],
  ['703', 'Ventes de produits résiduels', 'المبيعات من المنتجات المتبقية', 'Sales of Residual Products / Scrap', '70'],
  ['704', 'Ventes de travaux', 'مبيعات الأشغال', 'Sales of Contract Works', '70'],
  ['705', 'Ventes d’études', 'مبيعات الدراسات', 'Sales of Engineering & Studies', '70'],
  ['706', 'Autres prestations de services', 'تقديم الخدمات الأخرى', 'Rendering of Services', '70'],
  ['708', 'Produits des activités annexes', 'منتوجات الأنشطة الملحقة', 'Ancillary Activities Revenue', '70'],
  ['709', 'Rabais, remises et ristournes accordés', 'التخفيضات والتنزيلات والمحسومات الممنوحة', 'Sales Rebates & Discounts Granted', '70'],
  ['72', 'Production stockée ou déstockée', 'الإنتاج المخزن أو المنتقص من المخزون', 'Change in Finished Goods & WIP Inventories', '7'],
  ['723', 'Variation de stocks d’en-cours', 'تغير مخزونات المنتجات الجاري إنجازها', 'Variation of Work-in-Progress Inventories', '72'],
  ['724', 'Variation de stocks de produits', 'تغير مخزونات المنتجات', 'Variation of Product Inventories', '72'],
  ['73', 'Production immobilisée', 'الإنتاج المثبت', 'Own Work Capitalized', '7'],
  ['731', 'Production immobilisée d’actifs incorporels', 'الإنتاج المثبت للأصول المعنوية', 'Capitalized Intangible Asset Production', '73'],
  ['732', 'Production immobilisée d’actifs corporels', 'الإنتاج المثبت للأصول العينية', 'Capitalized Tangible Asset Production', '73'],
  ['74', 'Subventions d’exploitation', 'إعانات الاستغلال', 'Operating Grants', '7'],
  ['741', 'Subventions d’équilibre', 'إعانات التوازن', 'Balancing Operating Subsidies', '74'],
  ['748', 'Autres subventions d’exploitation', 'إعانات الاستغلال الأخرى', 'Other Operating Grants', '74'],
  ['75', 'Autres produits opérationnels', 'المنتوجات العملياتية الأخرى', 'Other Operating Income', '7'],
  ['751', 'Redevances pour concessions, brevets, licences, logiciels et valeurs similaires', 'الأتاوى عن الامتيازات، البراءات، الرخص، البرمجيات والقيم المماثلة', 'Royalties Received from Concessions & Licenses', '75'],
  ['752', 'Plus-values sur sorties d’actifs immobilisés non financiers', 'فوائض القيمة عن خروج أصول مثبتة غير مالية', 'Gains on Disposal of Non-Financial Fixed Assets', '75'],
  ['753', 'Jetons de présence et rémunérations d’administrateurs ou de gérants', 'أتعاب الحضور ومكافآت المتصرفين أو المسيرين', 'Directors Attendance Fees Received', '75'],
  ['754', 'Quotes-parts de subventions d’investissement virées au résultat de l’exercice', 'أقساط إعانات الاستثمار المحولة لنتيجة السنة المالية', 'Investment Grants Released to Income', '75'],
  ['755', 'Quote-part de résultat sur opérations faites en commun', 'حصة النتائج عن العمليات المنجزة بالاشتراك', 'Share of Profit on Joint Operations', '75'],
  ['756', 'Rentrées sur créances amorties', 'المقبوضات عن الحسابات الدائنة المهتلكة', 'Recoveries on Written-Off Receivables', '75'],
  ['757', 'Produits exceptionnels sur opérations de gestion', 'المنتوجات الاستثنائية عن عمليات التسيير', 'Exceptional Operating Income', '75'],
  ['758', 'Autres produits de gestion courante', 'المنتوجات الأخرى للتسيير الجاري', 'Other Current Management Income', '75'],
  ['76', 'Produits financiers', 'المنتوجات المالية', 'Financial Income', '7'],
  ['761', 'Produits de participations', 'منتوجات المساهمات', 'Income from Equity Participations', '76'],
  ['762', 'Revenus des actifs financiers', 'عائدات الأصول المالية', 'Income from Financial Assets', '76'],
  ['763', 'Revenus des créances', 'عائدات الحسابات الدائنة', 'Interest on Receivables', '76'],
  ['765', 'Écart d’évaluation sur actifs financiers – Plus-values', 'فارق التقييم عن الأصول المالية – فوائض القيمة', 'Fair Value Gains on Financial Assets', '76'],
  ['766', 'Gains de change', 'أرباح الصرف', 'Foreign Exchange Gains', '76'],
  ['767', 'Profits nets sur cessions d’actifs financiers', 'الأرباح الصافية عن عمليات التنازل عن الأصول المالية', 'Net Gains on Disposal of Financial Assets', '76'],
  ['768', 'Autres produits financiers', 'المنتوجات المالية الأخرى', 'Other Financial Income', '76'],
  ['77', 'Éléments extraordinaires (Produits)', 'العناصر غير العادية (المنتوجات)', 'Extraordinary Items – Income', '7'],
  ['78', 'Reprises sur pertes de valeur et provisions', 'الاسترجاعات عن خسائر القيمة والمؤونات', 'Reversals of Impairment Losses and Provisions', '7'],
  ['781', 'Reprises d’exploitation sur pertes de valeur et provisions – actifs non courants', 'استرجاعات الاستغلال عن خسائر القيمة والمؤونات – الأصول غير الجارية', 'Operating Reversals – Non-Current Assets', '78'],
  ['785', 'Reprises d’exploitation sur pertes de valeur et provisions – actifs courants', 'استرجاعات الاستغلال عن خسائر القيمة والمؤونات – الأصول الجارية', 'Operating Reversals – Current Assets', '78'],
  ['786', 'Reprises financières sur pertes de valeur et provisions', 'الاسترجاعات المالية عن خسائر القيمة والمؤونات', 'Financial Reversals of Provisions & Impairment', '78'],
];

const AUXILIARY_COLLECTIVE_PREFIXES = [
  '40',
  '41',
  '421',
  '455',
];

export function isAuxiliarySupportedCode(code: string): boolean {
  const clean = (code || '').trim();
  if (!clean) return false;
  return AUXILIARY_COLLECTIVE_PREFIXES.some(
    (prefix) => clean === prefix || clean.startsWith(prefix)
  );
}

export const OFFICIAL_SCF_ACCOUNTS: AccountSCF[] = RAW_OFFICIAL_SCF_DATA.map(
  ([code, name, nameAr, nameEn, parentId, description]) => ({
    code,
    name,
    nameAr,
    nameEn,
    level: Math.min(4, Math.max(1, code.length)) as 1 | 2 | 3 | 4,
    isSubAccount: code.length > 1,
    supportsAuxiliary: code.length >= 2 && isAuxiliarySupportedCode(code),
    parentId,
    description,
    isSystem: true,
  })
);

function compareScfCodes(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: false });
}

export function getScfAccountLabel(account: AccountSCF, lang: Language): string {
  if (lang === 'ar') return account.nameAr || account.name;
  if (lang === 'en') return account.nameEn || account.name;
  return account.name;
}

export function findScfAccount(code: string, catalog: AccountSCF[] = OFFICIAL_SCF_ACCOUNTS): AccountSCF | undefined {
  const clean = (code || '').trim();
  if (!clean) return undefined;
  const exact = catalog.find((a) => a.code === clean);
  if (exact) return exact;
  for (let len = clean.length - 1; len >= 1; len--) {
    const prefix = clean.slice(0, len);
    const parent = catalog.find((a) => a.code === prefix);
    if (parent) return parent;
  }
  return undefined;
}

/**
 * Merges persisted user accounts with the full official JORADP n° 19 catalog.
 * Upgrades any legacy placeholder names while preserving all custom user-created sub-accounts.
 */
export function mergeWithOfficialScfAccounts(persisted?: AccountSCF[] | null): AccountSCF[] {
  const byCode = new Map<string, AccountSCF>();

  for (const official of OFFICIAL_SCF_ACCOUNTS) {
    byCode.set(official.code, { ...official });
  }

  if (Array.isArray(persisted)) {
    for (const item of persisted) {
      if (!item || typeof item.code !== 'string') continue;
      const code = item.code.trim();
      if (!/^[1-7]\d{0,5}$/.test(code)) continue;

      const official = byCode.get(code);
      if (official) {
        // Preserve official JORADP n° 19 record (ensuring bilingual names & hierarchy)
        byCode.set(code, {
          ...official,
          supportsAuxiliary: item.supportsAuxiliary ?? official.supportsAuxiliary,
          description: item.description || official.description,
        });
      } else {
        // Custom user sub-account: infer parentId cleanly if missing
        const inferredParent =
          item.parentId ||
          (code.length > 3 ? code.slice(0, 3) : code.length > 2 ? code.slice(0, 2) : code.slice(0, 1));
        byCode.set(code, {
          ...item,
          code,
          level: Math.min(4, Math.max(1, code.length)) as 1 | 2 | 3 | 4,
          isSubAccount: code.length > 1,
          supportsAuxiliary: item.supportsAuxiliary ?? isAuxiliarySupportedCode(code),
          parentId: inferredParent,
          isSystem: false,
        });
      }
    }
  }

  return Array.from(byCode.values()).sort((a, b) => compareScfCodes(a.code, b.code));
}
